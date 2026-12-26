/**
 * 把 Blob 分块转为 base64 字符串（不带 data URL 前缀），用于 JSON 分片上传。
 * 每次只转换单块数据，不把整份文件读入内存。
 */
export const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("读取文件分块失败，请重试上传"));
    reader.onabort = () => reject(new Error("读取文件分块已取消"));
    reader.readAsDataURL(blob);
  });
