# Classic Docs Theme 配置说明

本文说明 `classic-docs` 阅读主题的可配置项、推荐写法，以及在 Studio 中对应的设置入口。

这是一份 **Reader-only** 的主题配置说明。Reader 有多个主题，选择建议见 [reader-theme-guide.md](reader-theme-guide.md)。Studio 不使用这份主题壳层。

## 适用范围

- 主题 ID：`classic-docs`
- `anydocs.config.json` 中的 `site.theme` 控制外观，`site.navigation.topNav` 控制可选顶栏。
- 配置来源：
  - 直接编辑项目配置文件
  - 通过 Studio 的 Project Settings 保存

---

## 最小配置

如果你只想使用默认的黑白风格，可以只保留主题 ID：

```json
{
  "site": {
    "theme": {
      "id": "classic-docs"
    }
  }
}
```

这会启用：

- 左侧固定导航布局
- 默认黑白中性色
- 侧边栏搜索
- 底部语言选择器

---

## 完整字段

`classic-docs` 当前支持以下字段：

```json
{
  "site": {
    "theme": {
      "id": "classic-docs",
      "branding": {
        "siteTitle": "AI Knowledge Base",
        "homeLabel": "Docs Home",
        "logoSrc": "/logo/brand.svg",
        "logoAlt": "AI Knowledge Base logo"
      },
      "chrome": {
        "showSearch": true
      },
      "colors": {
        "primary": "#111111",
        "primaryForeground": "#ffffff",
        "accent": "#f3f3ef",
        "accentForeground": "#111111",
        "sidebarActive": "#111111",
        "sidebarActiveForeground": "#ffffff"
      },
      "codeTheme": "github-dark"
    }
  }
}
```

---

## 字段说明

### `branding`

#### `branding.siteTitle`

- 类型：`string`
- 作用：控制左侧顶部品牌标题，以及移动端顶部标题
- 可选：是

#### `branding.logoSrc`

- 类型：`string`
- 作用：控制左侧顶部品牌 LOGO
- 可选：是
- 推荐：使用静态 URL 或站内资源路径，例如 `/logo/brand.svg`

#### `branding.logoAlt`

- 类型：`string`
- 作用：LOGO 的替代文本
- 可选：是

#### `branding.homeLabel`

- 类型：`string`
- 作用：保留给支持首页链接的主题使用
- 可选：是
- 说明：当前 `classic-docs` 已不在侧边栏底部显示该链接，因此通常不需要填写

### `chrome`

#### `chrome.showSearch`

- 类型：`boolean`
- 默认值：`true`
- 作用：控制左侧搜索框是否显示

### `colors`

以下字段都必须使用 `#RRGGBB` 格式：

- `colors.primary`
- `colors.primaryForeground`
- `colors.accent`
- `colors.accentForeground`
- `colors.sidebarActive`
- `colors.sidebarActiveForeground`

它们分别用于：

- 主要强调色
- 主要强调色上的文字颜色
- 柔和背景强调色
- 柔和强调色上的文字颜色
- 侧边栏当前激活项背景色
- 侧边栏当前激活项文字颜色

未填写的颜色会自动回退到主题默认值。

---

## 品牌区写法

`classic-docs` 的左上品牌区支持三种方式：

### 1. 纯标题

```json
{
  "site": {
    "theme": {
      "id": "classic-docs",
      "branding": {
        "siteTitle": "AI Knowledge Base"
      }
    }
  }
}
```

适合没有独立品牌图形、只想显示站点名称的文档站。

### 2. 纯 LOGO

```json
{
  "site": {
    "theme": {
      "id": "classic-docs",
      "branding": {
        "logoSrc": "/logo/brand.svg",
        "logoAlt": "Brand logo"
      }
    }
  }
}
```

适合品牌识别主要依赖图形标志，不希望顶部再出现文字标题的场景。

### 3. LOGO + 标题

```json
{
  "site": {
    "theme": {
      "id": "classic-docs",
      "branding": {
        "siteTitle": "AI Knowledge Base",
        "logoSrc": "/logo/brand.svg",
        "logoAlt": "AI Knowledge Base logo"
      }
    }
  }
}
```

这是最推荐的方式，适合产品文档、知识库和帮助中心。

---

## Studio 中如何配置

在 Studio 中打开右侧 `PROJECT SETTINGS` 后：

- `Docs Theme` 选择 `Classic Docs`
- `Site Title` 对应 `branding.siteTitle`
- `Classic Docs Appearance -> Logo Source` 对应 `branding.logoSrc`
- `Classic Docs Appearance -> Logo Alt Text` 对应 `branding.logoAlt`
- `Classic Docs Appearance -> Show Sidebar Search` 对应 `chrome.showSearch`
- `Classic Docs Appearance` 中的颜色输入框对应 `colors.*`

说明：

- 留空表示移除该覆盖值，并回退到主题默认样式
- 颜色字段仅接受 `#RRGGBB`

---

## 在顶栏增加公告入口

打开 Studio 的 `Project Settings → Reader → Top Navigation`，选择一种入口即可。没有配置有效入口时，Classic 保留原来的侧栏布局，不会自动添加公告。

- **公告在手册内**。在侧栏用 `Add Group` 建立顶级栏目，给各语言版本填相同的 `Group ID`，如 `updates`。旧栏目没有 ID 时，用 `Rename Group` 补填。ID 使用小写英文字母、数字和连接号，同一语言内要唯一。确认各语言的栏目均已保存后，在顶栏设置里点 `Add Group`，选中该栏目，填写各语言名称。
- **公告在已有网站或固定页面**。点 `Add Link`，填写完整的 HTTP、HTTPS 地址或以单斜线开头的站内路径，如 `/zh-Hant/news/`。可选在新标签页打开。站内固定路径不会随语言切换。

下例假设各语言的顶级栏目 ID 已有 `guide` 和 `updates`。把 `navigation` 合并到现有的 `site` 下，保留其余设置。

```json
{
  "site": {
    "theme": { "id": "classic-docs" },
    "navigation": {
      "topNav": [
        { "id": "docs", "type": "nav-group", "groupId": "guide", "label": { "zh-Hant": "產品手冊", "en": "Manual" } },
        { "id": "news", "type": "nav-group", "groupId": "updates", "label": { "zh-Hant": "公告", "en": "Announcements" } }
      ]
    }
  }
}
```

网站公告可将上例第二项替换为下列配置，发布前换成实际地址。

```json
{ "id": "news", "type": "external", "href": "https://example.org/news", "label": "公告", "openInNewTab": true }
```

分组入口打开当前语言下第一篇已发布、已通过所需审核且在菜单中可见的文章。没有可用文章的分组不显示入口。至少两个分组覆盖完整的顶层目录且没有跨组共享的文章时，侧栏才跟随当前分组切换。其余情况保留完整目录。修改后在 CLI 预览中分别检查各语言，静态站点需要重新构建。

---

## 布局说明

当前 `classic-docs` 的视觉行为如下：

- 宽屏下侧栏、正文和页内目录在同一居中容器内，容器最大宽度 1440px，正文最大宽度 820px。无页内目录的文章沿用相同的正文起点。
- 桌面端侧栏已可见时，首页隐藏重复的分类浏览面板。窄屏仍提供分类和菜单入口。
- 二级目录与首篇可见文章同名时，点击标题打开文章，点击箭头单独展开或收起子项。文章顺序保持不变。
- 左侧顶部品牌区不再显示额外边框容器
- 不再显示 `DOCUMENTATION` 这类辅助眉标题
- 左下角语言切换使用紧凑型下拉选择框
- 语言切换不会显示额外图标，只显示文字
- 底部不再显示 `Knowledge Home` / `Docs Home` 链接

---

## 校验规则

以下情况会在项目配置加载时直接报错：

- `chrome.showSearch` 不是布尔值
- 任意 `colors.*` 不是 `#RRGGBB`
- `branding.logoSrc` / `branding.logoAlt` / `branding.siteTitle` 如果类型错误会直接报错
- `branding.siteTitle` 和 `branding.logoSrc` 的空字符串会按“未设置”处理
- 当声明 `branding` 时，`branding.siteTitle` 和 `branding.logoSrc` 不能同时未设置，至少要提供一个

---

## 推荐示例

```json
{
  "version": 1,
  "projectId": "default",
  "name": "AI Docs",
  "defaultLanguage": "zh",
  "languages": ["zh", "en"],
  "site": {
    "theme": {
      "id": "classic-docs",
      "branding": {
        "siteTitle": "AI Knowledge Base",
        "logoSrc": "/logo/ai.svg",
        "logoAlt": "AI Knowledge Base logo"
      },
      "chrome": {
        "showSearch": true
      },
      "colors": {
        "primary": "#111111",
        "primaryForeground": "#ffffff",
        "accent": "#f4f1eb",
        "accentForeground": "#111111",
        "sidebarActive": "#111111",
        "sidebarActiveForeground": "#ffffff"
      },
      "codeTheme": "github-dark"
    }
  }
}
```

这套配置适合极简、稳定、偏产品文档风格的阅读站。
