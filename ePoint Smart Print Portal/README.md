# ePoint Smart Print Portal

**One Platform. Every Service.**

A professional Windows desktop printing application designed for cyber cafés, Xerox shops, printing centers, and digital service operators. Works 100% locally offline with native Windows printer driver integration.

## Architecture

- **Electron + React + TypeScript + Vite** — Modern desktop UI with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- **PDF.js (`pdfjs-dist`)** — Local bundled offline PDF previews and full in-app viewer (never launches external PDF viewers).
- **pdf-lib + Sharp** — High-quality PDF inspection and lossless/high-resolution temporary image-sequence layout generation (original files are never altered).
- **SQLite (`sql.js`)** — Atomic local database (`epoint-print.db` in Electron `userData`) storing job metadata, history, and settings without permanently storing document contents.
- **C#/.NET Native Print Helper (`native-print-helper/bin/ePointPrintHelper.exe`)** — Compiled against Windows .NET Framework 4.x (`System.Printing`, `ReachFramework`, `System.Drawing.Printing`, `Windows.Data.Pdf`) for real printer enumeration, USB/LAN/Wi-Fi detection, duplex (`Long Edge` / `Short Edge`) capability checks, spooler job ID capture, live monitoring, and job cancellation.
- **electron-builder** — Packages a standalone Windows NSIS installer (`.exe`).

## Project Structure

```text
electron/
  main.ts                  # Window lifecycle, single-instance lock, security settings
  preload.ts               # Typed contextBridge API (window.epoint)
  types.ts                 # Shared IPC and domain types
  ipc/                     # Input validation and IPC route handlers
  services/                # File validation, PDF/image processing, helper bridge, queue manager
  database/                # SQLite initialization, migrations, repositories
native-print-helper/
  Program.cs               # Native Windows printing helper (C# / .NET Framework 4.x)
  build.ps1                # Compiles using built-in Windows csc.exe
  ePointPrintHelper.csproj # Reference SDK-style project file
src/
  components/              # Sidebar, DropZone, PdfCard, PdfPreviewModal, ImageCard, SheetSequencePreview
  pages/                   # Dashboard, PDF Printing, Image Printing, Queue, History, Printers, Settings, About
  hooks/                   # Printer, PDF queue, Image queue, Print queue, Toast hooks
  utils/                   # Formatting, page range parser, offline PDF.js preview helper
  styles/                  # Light enterprise UI theme matched to ePoint brand palette
assets/
  logo.png                 # Original ePoint brand logo (copied from LOGO.png)
  icon.ico                 # Multi-resolution Windows icon generated from assets/logo.png
scripts/
  make-icon.mjs            # Regenerates assets/icon.ico from assets/logo.png
  run-tests.mjs            # Automated acceptance tests (uses real Windows spooler + PDF printer)
```

## Development & Build Commands

```powershell
# Compile native C# Windows Print Helper
npm run build:helper

# Typecheck renderer + Electron main/preload
npm run typecheck

# Compile Electron main/preload + React renderer
npm run build

# Launch the desktop app locally
npm start

# Run automated acceptance tests (non-destructive via Microsoft Print to PDF + real printer checks)
node scripts/run-tests.mjs

# Build Windows NSIS installer EXE (output in release/)
npm run pack:win
```

## Key Printing Guarantees

1. **Independent PDF Jobs:** Every uploaded PDF keeps its own independent copies, print sides, duplex binding, printer, and page range. Batch **Print All** submits each PDF sequentially as its own separate Windows print job — PDFs are **never merged or mixed**.
2. **Exact Image Sequence:** Reordering images via drag-and-drop or Up/Down buttons updates both the live front/back sheet preview and the actual printed order. Original image files remain untouched and are never mixed with PDFs.
3. **Honest Duplex & Offline Handling:** Printers reporting simplex-only or offline/error status trigger explicit warnings and block silent fallback unless the operator confirms single-sided printing.
4. **Spooler vs. Physical Verification:** Standard Windows drivers confirm when a job leaves the Windows Print Spooler without error rather than physical paper exit. Jobs note this explicitly in the Print Queue and History.
