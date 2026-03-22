# ProjectHub

本地项目管理工具，统一管理代码项目与文档资产，零云端依赖。

![Static Badge](https://img.shields.io/badge/Node.js-Express-green)
![Static Badge](https://img.shields.io/badge/Frontend-React_18-blue)
![Static Badge](https://img.shields.io/badge/Platform-Windows-lightgrey)

---

## 功能特性

**资产管理**
- 支持两种资产类型：代码项目（文件夹）和文档（单个文件）
- 添加时自动识别技术栈（React / Vue / Next.js / Swift / Python / Go / Rust 等）和目标平台
- 卡片视图 / 列表视图切换，支持置顶、状态标记（活跃 / 暂停 / 归档）
- 侧边栏多维度筛选：状态、平台、技术栈、标签

**属性系统**
- 内置 5 种属性类型：文本、进度、选项、日期、**链接**
- 链接类型自动识别网站（GitHub、Figma、Linear、Notion、Jira 等），可点击跳转
- 属性可固定到卡片列表行展示
- 内置属性模板：代码项目、文档、视频制作、设计项目

**右侧抽屉**
- 项目路径支持直接编辑或重新选择（路径失效时红色提示）
- Git 状态自动检测（分支、最近提交、变更文件数），仅对 Git 仓库显示
- 文件浏览器：支持文件预览（Markdown、图片、PDF、代码、Word、Excel 等）

**子文件夹管理**
- 在文件浏览器中为子文件夹添加星标和备注
- 星标文件夹在文件浏览器中置顶显示
- 抽屉底部生成「快捷目录」区块，支持一键在资源管理器 / 编辑器中打开指定子目录

**其他**
- 仪表盘：资产概览、最近活动、进度预览
- 资产关联：在项目间建立关联关系
- 深色 / 浅色主题，支持中英文切换
- 全局命令搜索（`Ctrl+K`）

---

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | React 18（CDN，无构建步骤）、Tailwind CSS、Babel Standalone |
| 后端 | Node.js、Express 5 |
| 数据存储 | 本地 JSON 文件 |

---

## 快速开始

**环境要求**：Node.js 18+

```bash
# 1. 克隆仓库
git clone https://github.com/origin-dong/ProjectHub.git
cd ProjectHub

# 2. 安装后端依赖
cd backend
npm install

# 3. 启动服务
node index.js
```

启动后访问 **http://localhost:3005**

---

## 项目结构

```
ProjectHub/
├── frontend/
│   └── index.html        # 单文件前端（React + 全部逻辑）
├── backend/
│   ├── index.js          # Express 服务端
│   ├── package.json
│   ├── assets.json       # 资产数据（运行后自动生成，不纳入版本控制）
│   ├── property-defs.json# 属性定义（运行后自动生成）
│   └── settings.json     # 用户设置（运行后自动生成）
└── DESIGN.md             # 设计文档（历史参考，以 README 为准）
```

数据文件在首次运行时自动创建，无需手动配置。

---

## 支持的编辑器

在设置页面配置编辑器命令，默认支持：

| 编辑器 | 命令 |
|---|---|
| VS Code | `code` |
| Cursor | `cursor` |
| Zed | `zed` |
| IntelliJ IDEA | `idea` |
