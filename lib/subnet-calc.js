'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["SubnetCalc"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  /* IP / CIDR 子网计算（IPv4 与 IPv6）。用 BigInt 保存地址，避免位运算精度问题。 */
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.parseIPv4 = parseIPv4;
  exports.formatIPv4 = formatIPv4;
  exports.parseIPv6 = parseIPv6;
  exports.formatIPv6 = formatIPv6;
  exports.parseCidr = parseCidr;
  exports.calculate = calculate;
  function parseIPv4(text) {
      const s = String(text || '').trim();
      const parts = s.split('.');
      if (parts.length !== 4)
          throw new Error('IPv4 地址必须是四段');
      let value = 0n;
      for (const p of parts) {
          if (!/^\d{1,3}$/.test(p))
              throw new Error('IPv4 段不是合法数字：' + p);
          const n = Number(p);
          if (n > 255)
              throw new Error('IPv4 段超出 0–255：' + p);
          value = (value << 8n) | BigInt(n);
      }
      return value;
  }
  function formatIPv4(value) {
      let v = BigInt(value) & 0xffffffffn;
      const parts = [];
      for (let i = 0; i < 4; i++) {
          parts.unshift(String(Number(v & 0xffn)));
          v >>= 8n;
      }
      return parts.join('.');
  }
  function extractV4Tail(s) {
      if (!s.includes('.'))
          return { text: s, tailV4: null };
      const idx = s.lastIndexOf(':');
      if (idx < 0)
          throw new Error('IPv6 里的 IPv4 尾部格式错误');
      const v4 = parseIPv4(s.slice(idx + 1));
      return { text: s.slice(0, idx + 1) + 'v4', tailV4: [(v4 >> 16n) & 0xffffn, v4 & 0xffffn] };
  }
  function expandV6Groups(part, tailV4) {
      const arr = part === '' ? [] : part.split(':');
      const out = [];
      for (const g of arr) {
          if (g === 'v4') {
              if (!tailV4)
                  throw new Error('IPv6 里出现未知占位');
              out.push(tailV4[0].toString(16), tailV4[1].toString(16));
          }
          else
              out.push(g);
      }
      return out;
  }
  function assembleV6Groups(lg, rg, hasDoubleColon) {
      if (!hasDoubleColon) {
          if (lg.length !== 8)
              throw new Error('IPv6 缺少 :: 时必须有 8 组');
          return lg;
      }
      if (lg.length + rg.length > 7)
          throw new Error('IPv6 的 :: 展开后超过 8 组');
      return [...lg, ...Array(8 - lg.length - rg.length).fill('0'), ...rg];
  }
  function validateV6Group(g) {
      if (!/^[0-9a-f]{1,4}$/.test(g))
          throw new Error('IPv6 组不是 1–4 位十六进制：' + g);
  }
  function parseIPv6(text) {
      const raw = String(text || '').trim().toLowerCase();
      if (!raw || !/^[0-9a-f:.]+$/.test(raw))
          throw new Error('IPv6 地址包含非法字符');
      if (raw.includes(':::'))
          throw new Error('IPv6 不允许连续三个冒号');
      const { text: s, tailV4 } = extractV4Tail(raw);
      const dbl = s.indexOf('::');
      if (dbl !== -1 && s.indexOf('::', dbl + 1) !== -1)
          throw new Error('IPv6 只能有一个 ::');
      const left = dbl === -1 ? s : s.slice(0, dbl);
      const right = dbl === -1 ? '' : s.slice(dbl + 2);
      if (dbl === -1 && s.endsWith(':'))
          throw new Error('IPv6 不能以单个冒号结尾');
      if (dbl === -1 && s.startsWith(':'))
          throw new Error('IPv6 不能以单个冒号开头');
      const lg = expandV6Groups(left.replace(/:$/, ''), tailV4);
      const rg = expandV6Groups(right.replace(/^:/, ''), tailV4);
      lg.forEach(validateV6Group);
      rg.forEach(validateV6Group);
      const groups = assembleV6Groups(lg, rg, dbl !== -1);
      let value = 0n;
      for (const g of groups)
          value = (value << 16n) | BigInt(parseInt(g, 16));
      return value;
  }
  function formatIPv6(value) {
      let v = BigInt(value) & ((1n << 128n) - 1n);
      const groups = [];
      for (let i = 0; i < 8; i++) {
          groups.unshift(Number(v & 0xffffn));
          v >>= 16n;
      }
      let bestStart = -1, bestLen = 0;
      for (let i = 0; i < 8;) {
          if (groups[i] !== 0) {
              i++;
              continue;
          }
          let j = i;
          while (j < 8 && groups[j] === 0)
              j++;
          if (j - i > bestLen && j - i >= 2) {
              bestStart = i;
              bestLen = j - i;
          }
          i = j;
      }
      const hex = groups.map((g) => g.toString(16));
      if (bestStart < 0)
          return hex.join(':');
      const left = hex.slice(0, bestStart).join(':');
      const right = hex.slice(bestStart + bestLen).join(':');
      return left + '::' + right;
  }
  function v4MaskToPrefix(mask) {
      const n = Number(mask);
      if (!Number.isInteger(n) || n < 0 || n > 0xffffffff)
          throw new Error('IPv4 掩码超出范围');
      const inv = (~n) >>> 0;
      if ((inv & (inv + 1)) !== 0)
          throw new Error('IPv4 掩码必须是连续的 1（例如 255.255.255.0）');
      let prefix = 0, x = n >>> 0;
      while (x) {
          prefix += x & 1;
          x >>>= 1;
      }
      return prefix;
  }
  function parsePrefixPart(prefixText, isV4, family, bits) {
      let prefix;
      if (!prefixText)
          prefix = bits;
      else if (isV4 && prefixText.includes('.'))
          prefix = v4MaskToPrefix(parseIPv4(prefixText));
      else {
          if (!/^\d{1,3}$/.test(prefixText))
              throw new Error('前缀长度必须是整数');
          prefix = Number(prefixText);
      }
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) {
          throw new Error('前缀长度超出范围：IPv' + family + ' 必须在 0–' + bits + ' 之间');
      }
      return prefix;
  }
  function parseCidr(input) {
      const s = String(input || '').trim();
      if (!s)
          throw new Error('请输入 IP 或 CIDR，例如 192.168.1.10/24');
      const slash = s.indexOf('/');
      const addrText = slash >= 0 ? s.slice(0, slash).trim() : s;
      const prefixText = slash >= 0 ? s.slice(slash + 1).trim() : '';
      const isV4 = addrText.includes('.') && !addrText.includes(':');
      const family = isV4 ? 4 : 6;
      const bits = isV4 ? 32 : 128;
      const address = isV4 ? parseIPv4(addrText) : parseIPv6(addrText);
      const prefix = parsePrefixPart(prefixText, isV4, family, bits);
      return { family, bits, address, prefix, addrText };
  }
  function prefixMask(bits, prefix) {
      if (prefix === 0)
          return 0n;
      return ((1n << BigInt(prefix)) - 1n) << BigInt(bits - prefix);
  }
  function calculate(input) {
      const parsed = parseCidr(input);
      const { family, bits, address, prefix } = parsed;
      const allOnes = (1n << BigInt(bits)) - 1n;
      const mask = prefixMask(bits, prefix);
      const wildcard = allOnes ^ mask;
      const network = address & mask;
      const last = network | wildcard;
      const total = 1n << BigInt(bits - prefix);
      let usable;
      if (family === 4) {
          if (prefix <= 30)
              usable = total - 2n;
          else if (prefix === 31)
              usable = 2n;
          else
              usable = 1n;
      }
      else {
          usable = prefix < 128 ? total - 1n : 1n;
      }
      const fmt = family === 4 ? formatIPv4 : formatIPv6;
      const binaryAddr = address.toString(2).padStart(bits, '0');
      const binaryMask = mask.toString(2).padStart(bits, '0');
      const binaryNet = network.toString(2).padStart(bits, '0');
      return {
          family,
          bits,
          address: fmt(address),
          prefix,
          cidr: fmt(network) + '/' + prefix,
          netmask: family === 4 ? formatIPv4(mask) : fmt(mask),
          wildcard: family === 4 ? formatIPv4(wildcard) : fmt(wildcard),
          network: fmt(network),
          broadcast: family === 4 ? formatIPv4(last) : null,
          last: fmt(last),
          first: fmt(family === 4 && prefix <= 30 ? network + 1n : network),
          rangeEnd: fmt(family === 4 && prefix <= 30 ? last - 1n : last),
          total: total.toString(),
          usable: usable.toString(),
          binary: { address: binaryAddr, mask: binaryMask, network: binaryNet },
      };
  }

  return exports;
});
