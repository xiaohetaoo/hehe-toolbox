'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["NetError"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.REASONS = void 0;
  exports.codeOf = codeOf;
  exports.explain = explain;
  exports.text = text;
  exports.REASONS = {
      ENOTFOUND: {
          text: '域名解析失败（DNS 查不到这个主机名）',
          advice: '检查主机名有没有拼错；能上网的话试试换成 IP 直连',
      },
      EAI_AGAIN: {
          text: 'DNS 暂时不可用（解析服务超时或繁忙）',
          advice: '稍等几秒重试；持续失败请检查本机 DNS 设置或 VPN',
      },
      ECONNREFUSED: {
          text: '连接被拒绝（对方端口没有服务在监听）',
          advice: '确认目标端口已开放、服务已启动；本机端口要确认程序真的在跑',
      },
      ETIMEDOUT: {
          text: '连接超时（对方没有在限定时间内响应）',
          advice: '可能是防火墙拦了或对方离线，先确认网络可达再重试',
      },
      ENETUNREACH: {
          text: '网络不可达（本机没有到该地址的路由）',
          advice: '检查是否连着网络、VPN 或代理是否正常',
      },
      EHOSTUNREACH: {
          text: '主机不可达（找不到通往该主机的路径）',
          advice: '确认目标主机在线、IP 正确，以及中间是否被防火墙阻断',
      },
      ECONNRESET: {
          text: '连接被对方重置（对端提前断开了）',
          advice: '重试一次；反复出现说明对端服务不稳定或有设备在中间干扰',
      },
      EPROTO: {
          text: '协议不匹配（常见于该用 https 却连了 http）',
          advice: '确认地址前缀与端口是否配套（443 一般是 https，80 是 http）',
      },
      CERT_HAS_EXPIRED: {
          text: '对方证书已过期',
          advice: '对方的站点证书过期了，换个地址或联系对方管理员',
      },
      UNABLE_TO_VERIFY_LEAF_SIGNATURE: {
          text: '无法验证对方证书（自签名或证书链不全）',
          advice: '如果是内网自签证书，这类工具默认会拒绝 —— 换个可信地址试',
      },
      ERR_INVALID_URL: {
          text: '地址格式不对',
          advice: '地址要以 http:// 或 https:// 开头',
      },
      ABORT: {
          text: '请求已取消或超时',
          advice: '重试一次；如果一直超时，检查网络与目标服务',
      },
  };
  function codeOf(err) {
      if (!err)
          return '';
      let cur = err;
      for (let depth = 0; depth < 4 && cur && typeof cur === 'object'; depth++) {
          const rec = cur;
          const c = rec.code || rec.errno || '';
          if (c && typeof c === 'string' && /^[A-Z]/.test(c))
              return c;
          cur = rec.cause;
      }
      return '';
  }
  function explain(err) {
      const code = codeOf(err);
      const rec = err && typeof err === 'object' ? err : null;
      if (!code && rec && rec.name === 'AbortError') {
          return Object.assign({ code: 'ABORT' }, exports.REASONS.ABORT);
      }
      const hit = exports.REASONS[code];
      if (hit)
          return Object.assign({ code }, hit);
      const raw = (rec && (rec.message || String(err))) || '未知网络错误';
      return {
          code: code || 'UNKNOWN',
          text: '网络请求失败',
          advice: '下面这行是原始报错，可据此判断原因：' + raw,
      };
  }
  function text(err) {
      const r = explain(err);
      return r.text + '\n建议：' + r.advice;
  }

  return exports;
});
