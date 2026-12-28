export function clipboardFiles(clipboard: DataTransfer): File[] {
  const files = Array.from(clipboard.files);
  if (files.length) return files;
  for (const item of Array.from(clipboard.items)) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return files;
}
