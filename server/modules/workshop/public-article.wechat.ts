export const WECHAT_LIMIT_MESSAGE =
  '微信暂时限制了文章读取。你可以在微信中打开文章，复制正文粘贴到这里，噜噜会继续帮你整理。';

export function isWechatHost(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase() === 'mp.weixin.qq.com';
  } catch {
    return false;
  }
}

export function isWechatVerificationPage(html: string): boolean {
  return (
    /环境异常|完成验证后即可继续访问|访问过于频繁|请完成验证|wappoc_appmsgcaptcha|appmsgcaptcha|secitptpage\/verify|验证码/u.test(
      html,
    ) && !/id=["']js_content["']/u.test(html)
  );
}

export function isWechatLoginPage(html: string): boolean {
  return (
    /请登录后查看|登录后继续访问|扫码登录|请先登录|登录已失效/u.test(html) &&
    !/id=["']js_content["']/u.test(html)
  );
}

export function classifyWechatBlock(
  html: string,
  finalUrl: string,
  rawUrl: string,
): 'wechat_verification' | 'wechat_login' | 'none' {
  const wechatSource = isWechatHost(finalUrl) || isWechatHost(rawUrl);
  if (!wechatSource) return 'none';
  const captchaRedirect = /wappoc_appmsgcaptcha|appmsgcaptcha|secitptpage\/verify/iu.test(
    finalUrl,
  );
  if (captchaRedirect || isWechatVerificationPage(html)) return 'wechat_verification';
  if (isWechatLoginPage(html)) return 'wechat_login';
  return 'none';
}
