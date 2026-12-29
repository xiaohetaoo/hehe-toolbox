/* 工具页文案「imgwatermark」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
    'use strict';
    root.ToolI18n.define('imgwatermark', {
        '拖入或选择要加水印的图片（可多选）': 'Drop or choose images to watermark (multi-select supported)',
        '已忽略 {n} 个非图片文件': 'Ignored {n} non-image file(s)',
        '右下': 'Bottom right',
        '左下': 'Bottom left',
        '右上': 'Top right',
        '左上': 'Top left',
        '正中': 'Center',
        '添加水印': 'Add watermark',
        '停止': 'Stop',
        '请先选择图片': 'Choose images first',
        '请输入水印文字': 'Enter the watermark text',
        '创建输出目录失败：': 'Could not create the output folder: ',
        '，失败 {n} 张': ', {n} failed',
        '已停止：已处理 {ok} 张{v}，剩余 {left} 张未处理；已输出的文件在 {dir}': 'Stopped: {ok} processed{v}, {left} left unprocessed; output files are in {dir}',
        '完成，成功 {ok} 张{v}，输出：{dir}': 'Done: {ok} succeeded{v}, output: {dir}',
        '失败明细：': 'Failure details: ',
        '选择图片': 'Choose images',
        '水印设置': 'Watermark settings',
        '文字': 'Text',
        '位置': 'Position',
        ' 字号': ' Size',
        ' 透明度%': ' Opacity %',
        '首图预览': 'First image preview',
    });
})((typeof window !== 'undefined' ? window : globalThis));
