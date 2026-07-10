# anbss TikTok Injector Extension

This is the MVP of the actual method: TikTok receives the midx-processed file, not the raw editor export.

## Install locally

1. Open Chrome/Arc: `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select this folder:

```text
extension/anbss-tiktok-injector
```

## Use

1. Make sure the midx backend is running on:

```text
https://api.midx.app (its Api midx)
```

2. Open TikTok Upload:

```text
https://www.tiktok.com/tiktokstudio/upload
```

3. Turn **midx** on in the extension popup.
4. Choose your final MP4/MOV as usual inside TikTok.
5. Wait for the green `Ready` status, then continue publishing without extra TikTok edits.

## What to test first

Use the same edit in three ways:

- normal TikTok upload of original file;
- manual upload of processed file from midx website;
- TikTok upload through this extension.

If the extension result is better than manual processed upload, then the upload-flow injection itself is helping.
