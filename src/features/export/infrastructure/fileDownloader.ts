import type { IFileDownloader } from "../domain/ports";

const BLOB_REVOKE_DELAY_MS = 60_000;

const webFileDownloader: IFileDownloader = {
  async downloadBlob(blob: Blob, filename: string): Promise<void> {
    if (!blob || blob.size === 0) {
      throw new Error("Generated export file was empty.");
    }
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      link.remove();
    }, 1_000);
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, BLOB_REVOKE_DELAY_MS);
  },
};

let _downloader: IFileDownloader = webFileDownloader;

export function setFileDownloader(downloader: IFileDownloader): void {
  _downloader = downloader;
}

export function getFileDownloader(): IFileDownloader {
  return _downloader;
}

export function triggerDownloadBlob(
  blob: Blob,
  filename: string,
): Promise<void> {
  return _downloader.downloadBlob(blob, filename);
}
