/* 工具页文案「subnet」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
  'use strict';
  root.ToolI18n.define('subnet', {
      '输入 IP 或 CIDR，例如 192.168.1.10/24 或 2001:db8::/32': 'Enter an IP or CIDR, e.g. 192.168.1.10/24 or 2001:db8::/32',
      '请输入要计算的 IP 或 CIDR': 'Enter the IP or CIDR to calculate',
      '子网计算模块未加载': 'Subnet calculator module is not loaded',
      '地址': 'Address',
      '前缀长度': 'Prefix length',
      '子网（CIDR）': 'Subnet (CIDR)',
      '子网掩码': 'Subnet mask',
      '通配符掩码': 'Wildcard mask',
      '网络地址': 'Network address',
      '广播地址': 'Broadcast address',
      '首个可用地址': 'First usable address',
      '末个可用地址': 'Last usable address',
      '可用主机数': 'Usable hosts',
      '地址总数': 'Total addresses',
      '二进制地址': 'Binary address',
      '二进制掩码': 'Binary mask',
      '二进制网络': 'Binary network',
      '✓ 计算完成 · IPv{family} /{prefix}': '✓ Calculated · IPv{family} /{prefix}',
      '输入': 'Input',
      '计算': 'Calculate',
      'IPv4 示例': 'IPv4 sample',
      'IPv6 示例': 'IPv6 sample',
      '复制 CIDR': 'Copy CIDR',
      '请先计算': 'Calculate first',
      '结果': 'Result',
  });
})(typeof window !== 'undefined' ? window : globalThis);
