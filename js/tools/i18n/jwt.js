/* 工具页文案「jwt」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('jwt', {
        '粘贴 JWT（可带 Bearer 前缀）…': 'Paste a JWT (Bearer prefix allowed)…',
        'HMAC 密钥原文，或 RS/ES 公钥 PEM / JWK…': 'HMAC secret text, or RS/ES public key PEM / JWK…',
        '当前时间': 'Current time',
        '状态：已过期': 'Status: expired',
        '状态：尚未生效': 'Status: not yet valid',
        '状态：未设置 exp（不过期）': 'Status: no exp claim (does not expire)',
        '状态：有效（未过期）': 'Status: valid (not expired)',
        'JWT 模块未加载': 'JWT module is not loaded',
        '✓ 解析通过 · {alg}': '✓ Decoded · {alg}',
        '✗ 解析失败：{e}': '✗ Decode failed: {e}',
        '请先解析一个有效的 JWT': 'Decode a valid JWT first',
        '请输入验签密钥': 'Enter the verification key',
        '验证中…': 'Verifying…',
        '签名验证通过': 'Signature verified',
        '不支持的签名算法：{alg}': 'Unsupported signature algorithm: {alg}',
        '令牌声明的算法与预期不一致': 'The token algorithm does not match the expected one',
        '令牌没有签名段': 'The token has no signature segment',
        '签名不匹配：密钥不对，或令牌被篡改': 'Signature mismatch: wrong key or the token was modified',
        '验签失败：{e}': 'Verification failed: {e}',
        '算法：{alg}': 'Algorithm: {alg}',
        '示例生成失败：{e}': 'Could not generate the example: {e}',
        '令牌': 'Token',
        '解析': 'Decode',
        '验证签名': 'Verify signature',
        '示例': 'Example',
        'Header': 'Header',
        'Payload': 'Payload',
        '复制 Header': 'Copy header',
        '复制 Payload': 'Copy payload',
        '时间与状态': 'Times and status',
        '验签密钥': 'Verification key',
    });
})((typeof window !== 'undefined' ? window : globalThis));
