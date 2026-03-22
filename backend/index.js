const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs-extra');
const { exec, execSync } = require('child_process');
const os = require('os');
const opn = require('opn');

const app = express();
const PORT = 3005;
const DATA_DIR = __dirname;
const ASSETS_FILE    = path.join(DATA_DIR, 'assets.json');
const PROP_DEFS_FILE = path.join(DATA_DIR, 'property-defs.json');
const SETTINGS_FILE  = path.join(DATA_DIR, 'settings.json');

app.use(cors());
app.use(express.json());

const frontendPath = path.join(__dirname, '..', 'frontend');
app.use(express.static(frontendPath));
app.get('/', (req, res) => res.sendFile(path.join(frontendPath, 'index.html')));

// ── Data Helpers ──────────────────────────────────────────────────────────────

async function getAssets() {
    if (!(await fs.pathExists(ASSETS_FILE))) await fs.writeJson(ASSETS_FILE, [], { spaces: 2 });
    return fs.readJson(ASSETS_FILE);
}
async function saveAssets(data) { return fs.writeJson(ASSETS_FILE, data, { spaces: 2 }); }

const DEFAULT_PROP_DEFS = [
    { id: 'prop_builtin_note', name: '备忘', type: 'text', icon: 'message-square', builtin: true }
];
async function getPropDefs() {
    if (!(await fs.pathExists(PROP_DEFS_FILE))) await fs.writeJson(PROP_DEFS_FILE, DEFAULT_PROP_DEFS, { spaces: 2 });
    return fs.readJson(PROP_DEFS_FILE);
}
async function savePropDefs(data) { return fs.writeJson(PROP_DEFS_FILE, data, { spaces: 2 }); }

async function getSettings() {
    if (!(await fs.pathExists(SETTINGS_FILE))) {
        const defaults = {
            theme: 'system',
            defaultView: 'dashboard',
            editor: 'cursor',
            editors: { vscode: 'code', cursor: 'cursor', zed: 'zed', idea: 'idea' }
        };
        await fs.writeJson(SETTINGS_FILE, defaults, { spaces: 2 });
    }
    return fs.readJson(SETTINGS_FILE);
}
async function saveSettings(data) { return fs.writeJson(SETTINGS_FILE, data, { spaces: 2 }); }

// ── Path Security ─────────────────────────────────────────────────────────────

async function isAllowedPath(targetPath) {
    const assets = await getAssets();
    const norm = path.normalize(targetPath);
    return assets.some(a => {
        const base = path.normalize(a.path);
        return norm === base || norm.startsWith(base + path.sep);
    });
}

// ── Type / Stack / Platform Detection ────────────────────────────────────────

async function detectAsset(assetPath) {
    const stat = await fs.stat(assetPath);

    if (stat.isFile()) {
        // All files are documents regardless of extension
        return {
            type: 'document',
            stack: [], platform: [], branch: null,
            templateHint: 'document'
        };
    }

    // Directory
    const files = await fs.readdir(assetPath).catch(() => []);
    let type = 'project';
    let stack = [];
    let platform = [];
    let templateHint = null;

    if (files.includes('package.json')) {
        const pkg = await fs.readJson(path.join(assetPath, 'package.json')).catch(() => ({}));
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };

        if (deps['react-native'])   { stack.push('React Native'); platform.push('iOS', 'Android'); }
        else if (deps['next'])      { stack.push('Next.js', 'React'); platform.push('Web'); }
        else if (deps['react'])     { stack.push('React'); platform.push('Web'); }
        else if (deps['vue'])       { stack.push('Vue'); platform.push('Web'); }
        else if (deps['electron'])  { stack.push('Electron'); platform.push('Windows', 'macOS'); }
        else if (deps['express'] || deps['fastify'] || deps['koa']) {
            stack.push('Node.js', 'Express'); platform.push('API');
        } else { stack.push('Node.js'); }

        if (deps['vite'])       stack.push('Vite');
        if (deps['webpack'])    stack.push('Webpack');
        if (deps['typescript'] || deps['@types/node']) stack.push('TypeScript');
        if (deps['prisma'] || deps['@prisma/client']) stack.push('Prisma');
        templateHint = 'code';

    } else if (files.some(f => f.endsWith('.xcodeproj') || f.endsWith('.xcworkspace'))) {
        stack.push('Swift');
        const hasPkg = files.includes('Package.swift');
        if (hasPkg) stack.push('SwiftUI');
        platform.push('iOS');
        templateHint = 'code';

    } else if (files.includes('requirements.txt') || files.includes('pyproject.toml') || files.includes('main.py')) {
        const req = files.includes('requirements.txt')
            ? await fs.readFile(path.join(assetPath, 'requirements.txt'), 'utf8').catch(() => '') : '';
        const pyproj = files.includes('pyproject.toml')
            ? await fs.readFile(path.join(assetPath, 'pyproject.toml'), 'utf8').catch(() => '') : '';
        const combined = req + pyproj;
        if (combined.includes('fastapi'))  { stack.push('Python', 'FastAPI'); platform.push('API'); }
        else if (combined.includes('django')) { stack.push('Python', 'Django'); platform.push('Web'); }
        else { stack.push('Python'); }
        templateHint = 'code';

    } else if (files.includes('go.mod')) {
        stack.push('Go'); templateHint = 'code';

    } else if (files.includes('Cargo.toml')) {
        stack.push('Rust'); templateHint = 'code';

    } else if (files.includes('pom.xml')) {
        stack.push('Java', 'Maven'); templateHint = 'code';

    } else if (files.includes('build.gradle') || files.includes('build.gradle.kts')) {
        stack.push('Kotlin', 'Gradle'); platform.push('Android'); templateHint = 'code';
    }

    // Document directory heuristic
    if (stack.length === 0 && files.length > 0) {
        const docExts = ['.md', '.pdf', '.txt', '.docx'];
        const docCount = files.filter(f => docExts.some(e => f.toLowerCase().endsWith(e))).length;
        if (docCount / files.length >= 0.7) {
            type = 'document';
            templateHint = 'document';
        }
    }

    // Git branch
    let branch = null;
    if (files.includes('.git')) {
        try {
            branch = execSync('git rev-parse --abbrev-ref HEAD', {
                cwd: assetPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000
            }).trim();
        } catch (e) { /* no branch */ }
    }

    return { type, stack, platform, branch, templateHint };
}

// ── Git Cache ─────────────────────────────────────────────────────────────────

const gitCache = new Map();

async function getGitInfo(assetPath) {
    const cached = gitCache.get(assetPath);
    if (cached && Date.now() - cached.ts < 30000) return cached.data;
    const execOpts = { cwd: assetPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000, shell: true };
    try {
        const branch = execSync('git rev-parse --abbrev-ref HEAD', execOpts).trim();
        const log = execSync('git log -1 --format=%s__SEP__%cr', execOpts).trim();
        const statusRaw = execSync('git status --short', execOpts).trim();
        const parts = log.split('__SEP__');
        let remoteUrl = '';
        try { remoteUrl = execSync('git remote get-url origin', execOpts).trim(); } catch {}
        // Convert SSH to HTTPS for clickable link
        if (remoteUrl.startsWith('git@')) {
            remoteUrl = remoteUrl.replace(/^git@([^:]+):/, 'https://$1/').replace(/\.git$/, '');
        } else if (remoteUrl.endsWith('.git')) {
            remoteUrl = remoteUrl.slice(0, -4);
        }
        const data = {
            branch,
            lastCommit: parts[0] || '',
            lastCommitTime: parts[1] || '',
            changedFiles: statusRaw ? statusRaw.split('\n').filter(Boolean).length : 0,
            remoteUrl: remoteUrl || ''
        };
        gitCache.set(assetPath, { ts: Date.now(), data });
        return data;
    } catch (e) {
        console.error(`[git] ${path.basename(assetPath)}: ${e.message?.split('\n')[0]}`);
        return null;
    }
}

// ── Activity Scanner ──────────────────────────────────────────────────────────

const BLACKLIST = new Set(['node_modules', '.git', '.next', 'dist', 'build', '__pycache__', '.DS_Store', '.idea', '.vscode', 'vendor', 'target', '.gradle', 'DerivedData']);
let activityCache = null;
let activityCacheTs = 0;

async function scanDir(root, dir, depth, since, results) {
    if (depth >= 3) return;
    let entries;
    try {
        entries = await Promise.race([
            fs.readdir(dir),
            new Promise((_, rej) => setTimeout(() => rej('timeout'), 2000))
        ]);
    } catch { return; }

    for (const name of entries) {
        if (BLACKLIST.has(name)) continue;
        const full = path.join(dir, name);
        try {
            const st = await fs.stat(full);
            if (st.isDirectory()) {
                await scanDir(root, full, depth + 1, since, results);
            } else if (st.mtimeMs > since) {
                results.push({ name, relativePath: path.relative(root, full), mtime: st.mtime, mtimeMs: st.mtimeMs });
            }
        } catch { /* skip */ }
    }
}

async function buildActivity(assets) {
    if (activityCache && Date.now() - activityCacheTs < 60000) return activityCache;
    const since = Date.now() - 7 * 86400000;
    const out = [];

    for (const asset of assets) {
        try {
            const st = await fs.stat(asset.path);
            if (st.isFile()) {
                if (st.mtimeMs > since) {
                    out.push({ assetId: asset.id, alias: asset.alias, path: asset.path, mtime: st.mtime, mtimeMs: st.mtimeMs, files: [] });
                }
                continue;
            }
            const files = [];
            await scanDir(asset.path, asset.path, 0, since, files);
            if (files.length) {
                files.sort((a, b) => b.mtimeMs - a.mtimeMs);
                out.push({ assetId: asset.id, alias: asset.alias, path: asset.path, mtime: files[0].mtime, mtimeMs: files[0].mtimeMs, files: files.slice(0, 10) });
            }
        } catch { /* skip */ }
    }

    out.sort((a, b) => b.mtimeMs - a.mtimeMs);
    activityCache = out;
    activityCacheTs = Date.now();
    return out;
}

// ── API: Assets ───────────────────────────────────────────────────────────────

app.get('/api/assets', async (req, res) => {
    try {
        const assets = await getAssets();
        const enriched = await Promise.all(assets.map(async a => {
            try {
                const st = await fs.stat(a.path);
                return { ...a, exists: true, lastModified: st.mtime };
            } catch { return { ...a, exists: false }; }
        }));
        res.json(enriched);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/assets', async (req, res) => {
    try {
        const { path: assetPath, alias, desc, type, status, platform, stack, labels, pinned, editor, properties, shownProps, relations } = req.body;
        if (!assetPath) return res.status(400).json({ error: 'path required' });

        const assets = await getAssets();
        if (assets.find(a => a.path === assetPath)) {
            const existing = assets.find(a => a.path === assetPath);
            return res.status(400).json({ error: 'already_exists', existingId: existing.id });
        }

        const newAsset = {
            id: Date.now().toString(),
            path: assetPath,
            alias: alias || path.basename(assetPath),
            desc: desc || '',
            type: type || 'project',
            status: status || 'active',
            platform: platform || [],
            stack: stack || [],
            labels: labels || [],
            pinned: pinned || false,
            editor: editor || null,
            addedAt: new Date().toISOString(),
            properties: properties || {},
            shownProps: shownProps || [],
            relations: relations || []
        };
        assets.push(newAsset);
        await saveAssets(assets);
        res.json(newAsset);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.patch('/api/assets/:id', async (req, res) => {
    try {
        const assets = await getAssets();
        const idx = assets.findIndex(a => a.id === req.params.id);
        if (idx === -1) return res.status(404).json({ error: 'not found' });

        if (req.body.path !== undefined) {
            const newPath = req.body.path.trim();
            if (newPath && newPath !== assets[idx].path) {
                gitCache.delete(assets[idx].path);
                assets[idx].path = newPath;
            }
        }
        const fields = ['alias', 'desc', 'type', 'status', 'platform', 'stack', 'labels', 'pinned', 'editor', 'properties', 'shownProps', 'relations', 'folderNotes'];
        for (const f of fields) if (req.body[f] !== undefined) assets[idx][f] = req.body[f];

        await saveAssets(assets);
        res.json(assets[idx]);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/assets/:id', async (req, res) => {
    try {
        let assets = await getAssets();
        assets = assets.filter(a => a.id !== req.params.id);
        await saveAssets(assets);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── API: Scan ─────────────────────────────────────────────────────────────────

const TEMPLATE_META = {
    code:     { name: '代码项目',    hint: '自动创建「开发进度」「发布状态」「当前版本」属性' },
    video:    { name: '视频/剪辑项目', hint: '自动创建「剪辑进度」「制作阶段」「客户名称」属性' },
    design:   { name: '设计项目',    hint: '自动创建「设计进度」「审核状态」「客户名称」属性' },
    document: { name: '文档资料',    hint: '自动创建「阅读进度」「审阅状态」属性' }
};

app.post('/api/asset/scan', async (req, res) => {
    try {
        const { path: scanPath } = req.body;
        if (!scanPath) return res.status(400).json({ error: 'path required' });

        const exists = await fs.pathExists(scanPath);
        if (!exists) return res.status(404).json({ error: 'path_not_found' });

        const assets = await getAssets();
        const existing = assets.find(a => a.path === scanPath);
        if (existing) return res.json({ alreadyExists: true, existingId: existing.id, alias: existing.alias });

        const result = await detectAsset(scanPath);
        const template = result.templateHint ? { key: result.templateHint, ...TEMPLATE_META[result.templateHint] } : null;

        res.json({
            ...result,
            suggestedAlias: path.basename(scanPath),
            template
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── API: Activity ─────────────────────────────────────────────────────────────

app.get('/api/activity', async (req, res) => {
    try {
        const assets = await getAssets();
        const activity = await buildActivity(assets);
        res.json(activity);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── API: Git ──────────────────────────────────────────────────────────────────

app.get('/api/git/:id', async (req, res) => {
    try {
        const assets = await getAssets();
        const asset = assets.find(a => a.id === req.params.id);
        if (!asset) return res.status(404).json({ error: 'not found' });
        const info = await getGitInfo(asset.path);
        res.json(info ? { hasGit: true, ...info } : { hasGit: false });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── API: Search ───────────────────────────────────────────────────────────────

app.get('/api/search', async (req, res) => {
    try {
        const { q } = req.query;
        if (!q || q.length < 2) return res.json([]);

        const assets = await getAssets();
        const ql = q.toLowerCase();
        const results = [];

        for (const asset of assets) {
            if (asset.type !== 'document') continue;
            try {
                const ext = path.extname(asset.path).toLowerCase();
                if (!['.md', '.txt'].includes(ext)) continue;
                const st = await fs.stat(asset.path);
                if (st.size > 500 * 1024) continue;
                const content = await fs.readFile(asset.path, 'utf8');
                const lines = content.split('\n');
                for (const line of lines) {
                    const idx = line.toLowerCase().indexOf(ql);
                    if (idx !== -1) {
                        const s = Math.max(0, idx - 20), e = Math.min(line.length, idx + q.length + 20);
                        results.push({ assetId: asset.id, alias: asset.alias, path: asset.path, snippet: '…' + line.slice(s, e) + '…' });
                        break;
                    }
                }
            } catch { /* skip */ }
        }
        res.json(results);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── API: Files ────────────────────────────────────────────────────────────────

app.get('/api/files', async (req, res) => {
    try {
        const { projectPath, subPath = '' } = req.query;
        if (!projectPath) return res.status(400).json({ error: 'projectPath required' });
        if (!(await isAllowedPath(projectPath))) return res.status(403).json({ error: 'forbidden' });

        const target = path.join(projectPath, subPath);
        const entries = await fs.readdir(target);
        const details = await Promise.all(entries.map(async name => {
            const full = path.join(target, name);
            const st = await fs.stat(full);
            return { name, path: full, isDirectory: st.isDirectory(), size: st.size, mtime: st.mtime };
        }));
        res.json(details.sort((a, b) => (b.isDirectory - a.isDirectory) || a.name.localeCompare(b.name)));
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/file/content', async (req, res) => {
    try {
        const { filePath } = req.query;
        if (!filePath) return res.status(400).json({ error: 'filePath required' });
        if (!(await isAllowedPath(filePath))) return res.status(403).json({ error: 'forbidden' });
        const content = await fs.readFile(filePath, 'utf-8');
        res.json({ content });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/image', async (req, res) => {
    try {
        const { filePath } = req.query;
        if (!filePath) return res.status(400).json({ error: 'filePath required' });
        if (!(await isAllowedPath(filePath))) return res.status(403).json({ error: 'forbidden' });
        const mimes = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
        const ext = path.extname(filePath).toLowerCase();
        res.setHeader('Content-Type', mimes[ext] || 'image/octet-stream');
        fs.createReadStream(filePath).pipe(res);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/file/raw', async (req, res) => {
    try {
        const { filePath } = req.query;
        if (!filePath) return res.status(400).json({ error: 'filePath required' });
        if (!(await isAllowedPath(filePath))) return res.status(403).json({ error: 'forbidden' });
        const ext = path.extname(filePath).toLowerCase();
        const mimes = {
            '.pdf': 'application/pdf',
            '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo',
            '.mkv': 'video/x-matroska', '.webm': 'video/webm',
            '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac',
            '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
            '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            '.doc': 'application/msword',
            '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            '.xls': 'application/vnd.ms-excel',
        };
        res.setHeader('Content-Type', mimes[ext] || 'application/octet-stream');
        res.setHeader('Content-Disposition', 'inline');
        fs.createReadStream(filePath).pipe(res);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── API: Property Definitions ─────────────────────────────────────────────────

app.get('/api/prop-defs', async (req, res) => {
    res.json(await getPropDefs());
});

app.post('/api/prop-defs', async (req, res) => {
    try {
        const { name, type, icon, options, color } = req.body;
        if (!name || !type) return res.status(400).json({ error: 'name and type required' });
        const defs = await getPropDefs();
        const nd = { id: 'prop_' + Date.now(), name, type, icon: icon || 'circle', ...(options && { options }), ...(color && { color }) };
        defs.push(nd);
        await savePropDefs(defs);
        res.json(nd);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.patch('/api/prop-defs/:id', async (req, res) => {
    try {
        const defs = await getPropDefs();
        const idx = defs.findIndex(d => d.id === req.params.id);
        if (idx === -1) return res.status(404).json({ error: 'not found' });
        if (defs[idx].builtin) return res.status(403).json({ error: 'builtin cannot be modified' });
        const { name, type, icon, options, color } = req.body;
        if (name    !== undefined) defs[idx].name    = name;
        if (type    !== undefined) defs[idx].type    = type;
        if (icon    !== undefined) defs[idx].icon    = icon;
        if (options !== undefined) defs[idx].options = options;
        if (color   !== undefined) defs[idx].color   = color;
        await savePropDefs(defs);
        res.json(defs[idx]);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/prop-defs/:id', async (req, res) => {
    try {
        const defs = await getPropDefs();
        const def = defs.find(d => d.id === req.params.id);
        if (!def) return res.status(404).json({ error: 'not found' });
        if (def.builtin) return res.status(403).json({ error: 'builtin cannot be deleted' });

        const assets = await getAssets();
        for (const a of assets) {
            if (a.properties?.[req.params.id] !== undefined) delete a.properties[req.params.id];
            if (a.shownProps) a.shownProps = a.shownProps.filter(id => id !== req.params.id);
        }
        await saveAssets(assets);
        await savePropDefs(defs.filter(d => d.id !== req.params.id));
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── API: Settings ─────────────────────────────────────────────────────────────

app.get('/api/settings', async (req, res) => {
    res.json(await getSettings());
});

app.patch('/api/settings', async (req, res) => {
    try {
        const settings = await getSettings();
        Object.assign(settings, req.body);
        await saveSettings(settings);
        res.json(settings);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── API: Native Path Picker ───────────────────────────────────────────────────

app.get('/api/pick-path', async (req, res) => {
    const type = req.query.type || 'folder'; // 'file' | 'folder'
    const tmpFile = path.join(os.tmpdir(), `ph_picker_${Date.now()}.ps1`);

    // Header: UTF-8 output + DPI awareness + TopMost owner form
    const header = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinDPI {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[WinDPI]::SetProcessDPIAware() | Out-Null
$f = New-Object System.Windows.Forms.Form
$f.TopMost = $true
$f.WindowState = 'Minimized'
$f.ShowInTaskbar = $false
$f.Show()
`;

    let body;
    if (type === 'file') {
        body = `
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = '选择文件'
$d.Filter = '所有文件|*.*'
$d.CheckFileExists = $true
$r = $d.ShowDialog($f)
$f.Dispose()
if ($r -eq 'OK') { Write-Output $d.FileName }
`;
    } else {
        body = `
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = '选择文件夹'
$d.ShowNewFolderButton = $false
$r = $d.ShowDialog($f)
$f.Dispose()
if ($r -eq 'OK') { Write-Output $d.SelectedPath }
`;
    }

    try {
        // BOM required so PowerShell 5.1 reads the file as UTF-8 (not system GBK)
        await fs.writeFile(tmpFile, '\uFEFF' + header + body, 'utf8');
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }

    exec(
        `powershell -NoProfile -ExecutionPolicy Bypass -File "${tmpFile}"`,
        { timeout: 60000, encoding: 'utf8' },
        async (err, stdout) => {
            await fs.remove(tmpFile).catch(() => {});
            if (err) return res.status(500).json({ error: err.message });
            const picked = stdout.trim();
            if (!picked) return res.json({ cancelled: true });
            res.json({ path: picked });
        }
    );
});

// ── API: Actions ──────────────────────────────────────────────────────────────

app.post('/api/actions/open', (req, res) => {
    const { path: p } = req.body;
    if (!p) return res.status(400).json({ error: 'path required' });
    opn(p);
    res.json({ success: true });
});

app.post('/api/actions/editor', async (req, res) => {
    const { path: p, editorKey } = req.body;
    if (!p) return res.status(400).json({ error: 'path required' });
    const settings = await getSettings();
    const key = editorKey || settings.editor || 'cursor';
    const cmd = settings.editors?.[key] || key;
    // On Windows, quoting the command name breaks PATH lookup for .cmd scripts (like VS Code's code.cmd)
    const command = process.platform === 'win32'
        ? `${cmd} "${p}"`
        : `"${cmd}" "${p}"`;
    exec(command, { timeout: 10000 }, err => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true });
    });
});

// ── API: Folder Structure ─────────────────────────────────────────────────────

async function scanFolders(rootPath, dir, depth, maxDepth) {
    if (depth >= maxDepth) return [];
    let entries;
    try { entries = await fs.readdir(dir); } catch { return []; }
    const result = [];
    for (const name of entries) {
        if (BLACKLIST.has(name) || name.startsWith('.')) continue;
        const full = path.join(dir, name);
        try {
            const st = await fs.stat(full);
            if (!st.isDirectory()) continue;
            const relPath = path.relative(rootPath, full).replace(/\\/g, '/');
            const children = await scanFolders(rootPath, full, depth + 1, maxDepth);
            result.push({ name, relPath, children });
        } catch { /* skip */ }
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
}

app.get('/api/asset/:id/folders', async (req, res) => {
    try {
        const assets = await getAssets();
        const asset = assets.find(a => a.id === req.params.id);
        if (!asset) return res.status(404).json({ error: 'not found' });
        if (asset.type === 'document') return res.json([]);
        const exists = await fs.pathExists(asset.path);
        if (!exists) return res.json([]);
        const tree = await scanFolders(asset.path, asset.path, 0, 2);
        res.json(tree);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Error Handler ─────────────────────────────────────────────────────────────

app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400) return res.status(400).json({ error: 'invalid JSON' });
    console.error(err);
    res.status(500).json({ error: err.message });
});

app.listen(PORT, () => {
    console.log(`ProjectHub running at http://localhost:${PORT}`);
});
