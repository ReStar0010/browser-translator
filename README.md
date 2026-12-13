# 氛圍翻譯 Vibe Translate

**English** | [繁體中文](#繁體中文)

Highlight text on any web page and a small floating panel streams a
Traditional-Chinese translation — token by token, fully on-device, no cloud, no
API key, no cost. Proper nouns (TrustZone, QEMU, Transformer…) stay in English.

It picks a backend automatically:

- **Google Chrome 138+** → built-in **Gemini Nano** (Prompt API). Nothing to run.
- **Arc / Edge / Brave / any other Chromium** → your **local Ollama** — the same
  backend as [zotero-vibe-reading](https://github.com/ReStar0010/zotero-vibe-reading).

This is the web-browser sibling of `zotero-vibe-reading`: the same floating-panel
UX, the same proper-noun-preserving prompt, the same per-selection cache.

## Features

- **Highlight to translate** — select text and the bottom-right panel streams the
  translation as it arrives.
- **Proper nouns stay English** — product / system / framework / model / author
  names are left as-is (a system prompt enforces it; this is why it uses the
  Prompt API, not the fixed-function Translator API).
- **Draggable panel** with copy / close, mounted in a Shadow DOM so the page's CSS
  can't break it.
- **Per-selection cache** in `chrome.storage.local` — a passage is translated
  once; re-selecting it (or a sub-span of it) shows instantly.
- **Dual backend** — Gemini Nano or local Ollama, auto-selected, switchable in
  settings.
- **Settings** — backend, Ollama endpoint/model, target language, temperature,
  editable system prompt, auto-translate toggle, plus a status badge and a live
  test.

## Requirements

Either backend works:

**A. Google Chrome 138+ (Gemini Nano)**
- First run downloads the model (~2.4 GB); needs ~22 GB free disk and a GPU with
  ≥ 4 GB VRAM (or sufficient RAM).
- If the badge says the model isn't ready: `chrome://flags` → enable **Prompt API
  for Gemini Nano** → restart; then `chrome://components` → update **Optimization
  Guide On Device Model**.

**B. Arc / Edge / Brave / any Chromium (local Ollama)** — see below.

## Install (unpacked)

1. `chrome://extensions` (or `arc://extensions`, `edge://extensions`) → enable
   **Developer mode**.
2. **Load unpacked** → select this folder.
3. Click the toolbar icon to open **Settings** and confirm the status badge is
   green.
4. **Reload any page** you want to translate — content scripts only inject into
   tabs opened *after* the extension loads.

## Use in Arc / Edge / Brave (local Ollama)

Gemini Nano is Google-Chrome-only, so on other Chromium browsers the extension
streams from a local Ollama instead (auto-selected when Gemini Nano is absent).

1. Allow the extension's origin (Ollama returns **403** to `chrome-extension://`
   by default), pull a model, and run the server:

   ```bash
   # one-off:
   OLLAMA_ORIGINS='chrome-extension://*' ollama serve
   ollama pull qwen2.5:3b
   ```

   To make it permanent (auto-start at login, survive reboot) via a macOS
   LaunchAgent, add this to `~/Library/LaunchAgents/com.ollama.serve.plist` under
   `EnvironmentVariables` and reload the agent:

   ```xml
   <key>OLLAMA_ORIGINS</key><string>chrome-extension://*</string>
   ```

   For tighter scope, use your extension's exact id instead of `*`
   (`chrome-extension://<id>`, shown on the extensions page).

2. Open the extension's **Settings**. Leave **Backend = Auto** (non-Chrome
   browsers auto-pick Ollama) or set **Ollama**. Defaults: endpoint
   `http://127.0.0.1:11434/v1/chat/completions`, model `qwen2.5:3b`.
3. The badge should read **本機 Ollama ✓**. Highlight text → it streams from Ollama.

> Ollama must be running for translation to work (same as `zotero-vibe-reading`).
> The two tools can share one Ollama; only the browser extension needs
> `OLLAMA_ORIGINS` (Zotero uses privileged HTTP and isn't subject to CORS).

## Usage

- Highlight text → the panel streams the translation.
- Or right-click a selection → **用「氛圍翻譯」翻譯選取文字** (works with
  auto-translate off).
- Drag the panel by its title bar; **複製** to copy, **✕** to hide (it reopens on
  the next selection).

## How it works

| Piece | Role |
|------|------|
| `src/content/content.js` | selection detection + Shadow-DOM panel + Port client |
| `src/background.js` (service worker) | backend dispatch; Gemini Nano `promptStreaming` **or** Ollama streaming; streams deltas over a Port |
| `src/lib/cache.js` | `chrome.storage.local` cache: exact + subset/superset lookup |
| `src/lib/prompt.js` | backend/target defaults + proper-noun system prompt |
| `src/options/*` | settings page |

The Prompt API (`LanguageModel`) is only exposed in extension contexts, so the
model lives in the **service worker**; the content script talks to it over a
long-lived `Port` and renders the streamed deltas. The Ollama path calls the
local OpenAI-compatible `/v1/chat/completions` endpoint with the same streaming
contract.

## Testing

From the repository root, use Node.js and npm to install Playwright and its
Chromium build. The tests open a visible Chromium window and load the unpacked
extension automatically. They use local test fixtures for both backends.

```bash
npm install
npx playwright install chromium
npm test
```

On Linux, use `npx playwright install --with-deps chromium` to install Chromium
with its system dependencies. On a machine without a graphical session, install
Xvfb and xauth and run `xvfb-run -a npm test`, as the PR workflow does.

- `npm run test:e2e` covers selection, translation streaming, and caching with a
  mock Gemini Nano stream.
- `npm run test:ollama` covers streaming from a local test server and checks the
  real Chromium clipboard. It waits for the full translation, clicks **複製**,
  waits for **已複製**, and compares the clipboard text to the entire expected
  translation, including paragraph breaks and the final sentence. A successful
  clipboard check prints `Chromium clipboard contains the full Ollama translation`.
- `npm run test:hang` checks that a stalled model surfaces an error.

To check copying manually, load the extension unpacked and configure a working
backend. On a regular web page, select a long passage and wait for the translation
to finish. Click **複製**, wait for **已複製**, and paste into a plain-text editor.
Compare the pasted text with the entire translation in the panel, scrolling
through the panel if needed. Check the punctuation, line breaks, and ending.

## Limitations

- Top frame only — selections inside iframes aren't caught.
- No in-page PDF support — Chrome's native PDF viewer blocks content scripts; that
  would need a bundled PDF.js viewer.
- The model session is hosted in the service worker; very long translations are
  bounded by its lifetime (fine for sentence/paragraph selections).

## Credits

- [zotero-vibe-reading](https://github.com/ReStar0010/zotero-vibe-reading) —
  panel / cache / prompt design and the Ollama backend.
- [aaaddress1/vibe-reading](https://github.com/aaaddress1/vibe-reading) — the
  original Gemini Nano Chrome extension this borrows the integration from.

## License

[MIT](LICENSE)

---

## 繁體中文

[English](#氛圍翻譯-vibe-translate) | **繁體中文**

在任何網頁反白文字，右下角的浮動視窗就逐字串流顯示繁體中文翻譯——完全在本機執行，
不經雲端、零 API Key、零費用。專有名詞（TrustZone、QEMU、Transformer…）保留英文。

它會自動選後端：

- **Google Chrome 138+** → 瀏覽器內建的 **Gemini Nano**（Prompt API），不必另外跑東西。
- **Arc / Edge / Brave / 其它 Chromium** → 你的**本機 Ollama**，與
  [zotero-vibe-reading](https://github.com/ReStar0010/zotero-vibe-reading) 同一個後端。

這是 `zotero-vibe-reading` 的網頁瀏覽器版：一樣的浮動視窗 UX、一樣保留專有名詞的
prompt、一樣的逐段快取。

## 功能

- **反白即譯**——選取文字，右下角視窗逐字串流顯示譯文。
- **專有名詞保留英文**——產品／系統／框架／模型／人名都原樣保留（由 system prompt
  強制；這也是為什麼用 Prompt API 而非固定功能的 Translator API）。
- **可拖曳視窗**，附複製／關閉，掛在 Shadow DOM 裡，網頁 CSS 無法破壞它。
- **逐段快取**（`chrome.storage.local`）——同一段只翻一次；重選（或選其中一小段）
  即時顯示。
- **雙後端**——Gemini Nano 或本機 Ollama，自動選擇，可在設定切換。
- **設定面板**——後端、Ollama 端點／模型、目標語言、temperature、可編輯的 system
  prompt、反白自動翻譯開關，外加狀態徽章與即時測試。

## 系統需求

兩種後端擇一即可：

**A. Google Chrome 138+（Gemini Nano）**
- 首次使用會下載模型（約 2.4 GB）；需約 22 GB 可用空間與 ≥ 4 GB VRAM 的 GPU（或足夠
  RAM）。
- 若徽章顯示模型未就緒：`chrome://flags` 啟用 **Prompt API for Gemini Nano** → 重啟；
  再到 `chrome://components` 更新 **Optimization Guide On Device Model**。

**B. Arc / Edge / Brave / 任何 Chromium（本機 Ollama）**——見下方。

## 安裝（未封裝）

1. `chrome://extensions`（或 `arc://extensions`、`edge://extensions`）→ 開啟
   **開發人員模式**。
2. **載入未封裝項目** → 選這個資料夾。
3. 點工具列圖示開**設定**，確認狀態徽章是綠的。
4. **重新整理**你要翻譯的頁面——content script 只會注入到「擴充載入之後」開啟的分頁。

## 在 Arc / Edge / Brave 使用（本機 Ollama）

Gemini Nano 只支援 Google Chrome，所以在其它 Chromium 瀏覽器上，擴充會改用本機
Ollama 串流（偵測不到 Gemini Nano 時自動切換）。

1. 允許擴充的來源（Ollama 預設對 `chrome-extension://` 回 **403**）、拉模型、啟動
   伺服器：

   ```bash
   # 臨時：
   OLLAMA_ORIGINS='chrome-extension://*' ollama serve
   ollama pull qwen2.5:3b
   ```

   要永久生效（登入自動啟動、重開機也在）可用 macOS LaunchAgent：在
   `~/Library/LaunchAgents/com.ollama.serve.plist` 的 `EnvironmentVariables` 裡加上
   以下，再重新載入該 agent：

   ```xml
   <key>OLLAMA_ORIGINS</key><string>chrome-extension://*</string>
   ```

   想更嚴謹可把 `*` 換成擴充的實際 id（`chrome-extension://<id>`，在擴充頁可看到）。

2. 開擴充的**設定**。維持 **後端＝自動**（非 Chrome 會自動選 Ollama）或選 **Ollama**。
   預設：端點 `http://127.0.0.1:11434/v1/chat/completions`、模型 `qwen2.5:3b`。
3. 徽章會顯示 **本機 Ollama ✓**。反白文字 → 由 Ollama 串流翻譯。

> 要能翻譯，Ollama 必須在執行（和 `zotero-vibe-reading` 一樣）。兩個工具可共用同一個
> Ollama；只有瀏覽器擴充需要 `OLLAMA_ORIGINS`（Zotero 走特權 HTTP，不受 CORS 限制）。

## 使用

- 反白文字 → 視窗串流顯示譯文。
- 或在選取的文字上按右鍵 → **用「氛圍翻譯」翻譯選取文字**（自動翻譯關閉時也能用）。
- 抓標題列拖曳視窗；**複製**複製譯文，**✕**關閉（下次選字會再開）。

## 運作方式

| 元件 | 角色 |
|------|------|
| `src/content/content.js` | 偵測選取 ＋ Shadow DOM 視窗 ＋ Port 用戶端 |
| `src/background.js`（service worker） | 後端分派；Gemini Nano `promptStreaming` **或** Ollama 串流；透過 Port 傳 deltas |
| `src/lib/cache.js` | `chrome.storage.local` 快取：完全比對 ＋ 子／母段比對 |
| `src/lib/prompt.js` | 後端／目標語言預設 ＋ 保留專有名詞的 system prompt |
| `src/options/*` | 設定頁 |

Prompt API（`LanguageModel`）只在擴充環境中存在，所以模型放在 **service worker**；
content script 透過長連線 `Port` 與它溝通並渲染串流的 deltas。Ollama 路徑則呼叫本機
OpenAI 相容的 `/v1/chat/completions` 端點，使用同一套串流介面。

## 測試

在專案根目錄使用 Node.js 和 npm 安裝 Playwright 及其 Chromium。測試會開啟
有視窗的 Chromium 並自動載入未封裝擴充套件，兩種翻譯後端都使用本機測試資料。

```bash
npm install
npx playwright install chromium
npm test
```

在 Linux 上，可用 `npx playwright install --with-deps chromium` 一併安裝 Chromium
和系統依賴。沒有圖形介面時，先安裝 Xvfb 和 xauth，再比照 PR 工作流程執行
`xvfb-run -a npm test`。

- `npm run test:e2e` 使用模擬的 Gemini Nano 串流，驗證反白、串流顯示與快取。
- `npm run test:ollama` 使用本機測試伺服器驗證串流與 Chromium 的真實剪貼簿。
  測試會等待完整譯文顯示，點擊 **複製**，等按鈕顯示 **已複製**，再逐字比對
  剪貼簿文字和預期譯文，包括段落換行與最後一句。剪貼簿驗證通過時會輸出
  `Chromium clipboard contains the full Ollama translation`。
- `npm run test:hang` 驗證模型卡住時會顯示錯誤。

手動驗證時，先載入未封裝擴充套件並設定可用的翻譯後端。在一般網頁反白一段較長的
文字，等翻譯完成後點擊 **複製**。看到 **已複製** 後，貼到純文字編輯器，與面板裡的
完整譯文比對。必要時捲動面板，確認標點、換行與結尾完全一致。

## 限制

- 只處理最上層 frame——iframe 內的選取不會被捕捉。
- 不支援網頁內 PDF——Chrome 內建 PDF 檢視器會擋掉 content script；要支援得自帶 PDF.js
  檢視器。
- 模型 session 放在 service worker，過長的翻譯受其生命週期限制（句子／段落等級沒問題）。

## 致謝

- [zotero-vibe-reading](https://github.com/ReStar0010/zotero-vibe-reading)——視窗／
  快取／prompt 設計與 Ollama 後端。
- [aaaddress1/vibe-reading](https://github.com/aaaddress1/vibe-reading)——原始的
  Gemini Nano Chrome 擴充，整合方式參考自此。

## 授權

[MIT](LICENSE)
