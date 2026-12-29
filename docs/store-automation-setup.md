# 把 GitHub 构建接到微软应用商店（自动化发布）

> **当前状态（2026-12-29 R488）：尚未接入。** `release.yml` 目前只构建并在 Actions artifact 中保留 `appx-for-store`，不自动提交 Partner Center；商店上传与认证仍由开发者手工完成。本文是配置 Entra 租户、密钥与 `msstore` CLI 的操作指南，配好并在独立工作流验证通过前不要直接接进发版主链路。
>
> 目标：打一个 tag，CI 自动构建 .appx 并提交到 Partner Center，等待认证。
>
> 现状：应用已上架（`核核工具箱`，Product ID `9P3RBH6T8MXL`），免费产品。
> 这是走自动化的前提 —— 微软的 API 只能**更新已上架**的应用，不能首次发布。

---

## 一、整体机制

```
你打 tag v0.10.5
      ↓
GitHub Actions（release.yml）
      ↓  构建出 dist/核核工具箱 0.10.5.appx
      ↓  microsoft/microsoft-store-apppublisher@v1.1 装好 msstore CLI
      ↓  msstore reconfigure 用 4 个密钥认证
      ↓
msstore publish → Partner Center submission API
      ↓
Partner Center 创建新提交 → 进入认证队列
      ↓
认证通过（约 1~3 天）→ 用户能更新
```

**注意**：CI 只负责「提交」，认证仍需微软审核。提交成功后你会收到邮件。

---

## 二、需要准备的 4 个密钥

这四个都要加到 GitHub 仓库的 Secrets 里。

### 1. `AZURE_AD_TENANT_ID`（租户 ID）

**哪拿**：<https://entra.microsoft.com> → 左侧 **Identity** → **Overview** → 复制 **Tenant ID**

格式像 `12345678-1234-1234-1234-123456789abc`（GUID）。

### 2. `AZURE_AD_APPLICATION_CLIENT_ID`（应用 ID）

**哪拿**：Entra → **Applications** → **App registrations** → 选中你注册的应用 → 复制 **Application (client) ID**

### 3. `AZURE_AD_APPLICATION_SECRET`（客户端密钥）

**哪拿**：同一页面 → **Certificates & secrets** → **Client secrets** → **New client secret** → 创建后**立刻复制 value**

⚠️ **这个值只显示一次**，关掉页面就再也看不到，只能重建。

### 4. `SELLER_ID`（卖家 ID）

**哪拿**：<https://partner.microsoft.com/dashboard> → **Account settings** → **Developer settings**（或 **Identifiers**）→ 找 **Publisher ID** 或 **Seller ID**

⚠️ **不要和 `identityName` 搞混**：
- `identityName` = `0E3B96CF.609877AA4824A`（包标识，写在 package.json 里）
- `SELLER_ID` = Partner Center 账户级的卖家 ID（另一个值）

---

## 三、前置配置（必须在 Partner Center 和 Entra 里做完）

这四步**只能你在浏览器里做**，我做不了。

### 第 1 步：确认 Entra 租户已关联

Partner Center → **Account settings** → **User management**

看左侧有没有 **Microsoft Entra applications** 这个标签页。

| 情况 | 怎么办 |
|---|---|
| **有** | 已关联，跳到第 2 步 |
| **没有** | 需要关联。点 **Associate Microsoft Entra ID with your Partner Center account**，用现有租户或新建一个 |

### 第 2 步：在 Entra 注册应用

1. 打开 <https://entra.microsoft.com>
2. **Applications** → **App registrations** → **New registration**
3. 名称填 `hehe-toolbox-store-publisher`（或任意）
4. **Supported account types** 选 **Accounts in this organizational directory only**
5. **Redirect URI** 留空（不需要）
6. 点 **Register**
7. 记下 **Application (client) ID**
8. 左侧 **Certificates & secrets** → **New client secret**
   - Description: `github-actions`
   - Expires: 建议 **24 months**（到期要换）
   - 点 **Add** → **立刻复制 Value**

### 第 3 步：把应用加到 Partner Center 并给 Manager 角色

1. Partner Center → **Account settings** → **User management**
2. 点 **Microsoft Entra applications** 标签
3. 点 **Add Microsoft Entra application**
4. 从列表里选你刚注册的那个应用
5. **Role** 选 **Manager**（必须，否则 API 无权限）
6. 保存

### 第 4 步：确认应用已上架

Partner Center → **Apps and games** → **核核工具箱** → 状态应是 **In the Store** 或 **Published**。

如果还是「认证中」，**必须等它完全上架**再做自动化 —— 文档明确要求「app must already be published and live」。

---

## 四、把密钥加进 GitHub

仓库页 → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**

逐个添加：

| Name | Value |
|---|---|
| `AZURE_AD_TENANT_ID` | 第 1 步拿的 |
| `AZURE_AD_APPLICATION_CLIENT_ID` | 第 2 步拿的 |
| `AZURE_AD_APPLICATION_SECRET` | 第 2 步的 secret value |
| `SELLER_ID` | 第 4 个密钥 |

⚠️ **Secret 名字必须完全一致**，大小写敏感。

---

## 五、验证（先手动跑，别直接接 CI）

我建议**分两步**：先验证能读到商店数据，再接线。

### 为什么先验证

如果租户关联或角色配错了，直接接进 `release.yml` 会**每次发版都失败**，而且失败在最后一步 —— 前面的构建全白跑。先单独验证一遍，问题好定位。

### 验证 workflow

我准备了一个手动触发的 workflow（`store-verify.yml`），只在 Actions 页面点按钮运行：

```
Actions → Store Verify → Run workflow
```

它会依次执行：

1. `msstore reconfigure` —— 验证 4 个密钥有效
2. `msstore submission get 9P3RBH6T8MXL` —— 验证有读取权限
3. 打印当前商店里的版本号与提交状态

**如果这一步成功**，说明认证和权限都对了，可以接进 release。

**如果失败**，错误信息会直接指出是哪一环：
- `AADSTS7000215` → Client Secret 错了或过期
- `AADSTS700016` → Client ID 错了，或应用没加到 Partner Center
- `403` → 角色不是 Manager
- `404` → Product ID 错了，或应用还没上架

---

## 六、正式接入 release.yml

验证通过后，在 `release.yml` 的「Publish release with assets」之后追加（或我帮你改）：

```yaml
      # ---------- 提交到微软商店 ----------
      - name: Configure Microsoft Store CLI
        uses: microsoft/microsoft-store-apppublisher@v1.1

      - name: Reconfigure store credentials
        shell: pwsh
        run: |
          msstore reconfigure `
            --tenantId ${{ secrets.AZURE_AD_TENANT_ID }} `
            --sellerId ${{ secrets.SELLER_ID }} `
            --clientId ${{ secrets.AZURE_AD_APPLICATION_CLIENT_ID }} `
            --clientSecret ${{ secrets.AZURE_AD_APPLICATION_SECRET }}

      - name: Publish appx to Microsoft Store
        shell: pwsh
        run: |
          $appx = Get-ChildItem dist/'核核工具箱 ' + ${{ github.ref_name }}.TrimStart('v') + '.appx'
          msstore publish $appx.FullName -id 9P3RBH6T8MXL
```

### 几个细节

**① 为什么用 `shell: pwsh`**：微软文档里的续行符是 PowerShell 的反引号 `` ` ``，在 `bash` 下不认。

**② appx 文件名带空格**：`核核工具箱 0.10.4.appx`，所以要用引号 + `Get-ChildItem`，不能直接拼字符串。

**③ 是否要阻塞发版**：如果商店提交失败，GitHub Release 已经发出去了。两种做法：
- **联网不阻塞**（`continue-on-error: true`）—— 商店失败不影响用户从 GitHub 下载
- **阻塞**（默认）—— 商店失败就整体失败，你再手动重试

我建议 **不阻塞**，因为 GitHub Release 和商店是两个渠道，一个失败不该拖累另一个。

---

## 七、常见问题

### Q1：认证失败怎么办？

Partner Center 会给你一个认证报告（就是之前那个 ZIP）。修完后**重新跑 workflow** 即可，不需要改版本号。

### Q2：能不能自动提高版本号？

可以，但**不建议**全自动。版本号涉及 `package.json` / `package-lock.json` / 发行说明三处同步，自动改容易漏。建议还是本地 `npm run version:bump` 后提交，CI 只负责构建发布。

### Q3：Secret 过期了怎么办？

Client Secret 有有效期（最长 24 个月）。到期后：
1. Entra → 应用 → Certificates & secrets → 新建
2. 更新 GitHub Secret `AZURE_AD_APPLICATION_SECRET`
3. 旧 secret 可以留着待删

**建议在日历里设个提醒**，或者记在 `docs/store-automation-setup.md` 里。

### Q4：能同时发布到 GitHub Release 和商店吗？

能，它们互不干扰。现在 `release.yml` 已经发 GitHub Release，加上商店步骤就是双通道。

### Q5：`msstore publish` 会不会覆盖商店页面信息？

**不会**。`publish` 只提交包。商店页的描述、截图、分类等信息保持不变。
如果要用 API 改元数据，那是另一套命令（`msstore submission updateMetadata`），我们不需要。

---

## 八、速查表

```bash
# 本地验证 appx 能不能提交（不需要密钥）
npm run verify:appx
npm run check:store

# 看 store CLI 有哪些命令
npx msstore --help

# 读取当前商店提交状态（需要先 reconfigure）
npx msstore submission get 9P3RBH6T8MXL
```

### 官方文档

- [用 GitHub Actions 发布到商店](https://learn.microsoft.com/en-us/windows/apps/publish/msstore-dev-cli/github-actions)
- [Microsoft Store submission API](https://learn.microsoft.com/en-us/windows/apps/publish/store-submission-api)
- [Microsoft Store Developer CLI 命令参考](https://learn.microsoft.com/en-us/windows/apps/publish/msstore-dev-cli/overview)
- [Partner Center 关联 Entra 租户](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/associate-existing-azure-ad-tenant-with-partner-center-account)
