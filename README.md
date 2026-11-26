# 📦 Dependencies

- **Node.js** v20+
- **ffmpeg** (required for media processing)
  - **Windows:** Put it at `C:\\ffmpeg\\bin\\ffmpeg.exe`
  - **Linux:** `sudo apt install ffmpeg`
  - **Termux:** `pkg install ffmpeg`
- **Git** (for auto-update)

## 🚀 Install

```bash
npm install
```

## ▶️ Start the Bot

```bash
npm start
```

## 👤 First Run Setup

On first run (no owner saved yet in `.DATABASE/owner.json`, which is gitignored
so it's never pushed to GitHub), the bot will ask for the owner's WhatsApp
number. Either format works:

- `08xxxxxxxxxx`
- `62xxxxxxxxxx`

It's only asked once — after that it's saved locally and skipped on future
starts.

## 🔐 Pair Your Device

Right after that, on first run, choose one of the following:

1. **QR Code**
2. **Pairing Code** (via the bot's own number)

Follow the on-screen instructions.

## 📂 Project Structure

```text
.
├── main.js
├── index.js
├── config.json
├── logs.md
├── package.json
├── assets/
├── command/
├── _plugins/
│   ├── ai/
│   ├── ai-image/
│   ├── berita/
│   ├── downloader/
│   ├── general/
│   ├── group/
│   ├── maker/
│   ├── owner/
│   └── tools/
├── system/
├── session/
└── tmp/
```
