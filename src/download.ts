export function download(name: string, mime: string, content: string, notify?: (text: string) => void) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  notify?.(`Exported ${name}.`);
}
