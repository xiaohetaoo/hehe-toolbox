/* 工具脚本按需加载器（TypeScript 源）。 */
(function () {
    const w = Object(window);
    const loaded = new Map();
    const DOMAIN_FOR_FILE = {
        'js/tools/acl-repair.js': 'aclrepair',
        'js/tools/app-library.js': 'applib',
        'js/tools/chain.js': 'chain',
        'js/tools/convert.js': 'convert',
        'js/tools/cron-parser.js': 'cron',
        'js/tools/dev.js': 'dev',
        'js/tools/dev-color.js': 'dev',
        'js/tools/diff3.js': 'diff3',
        'js/tools/dir-move.js': 'dirmove',
        'js/tools/disk-health.js': 'diskhealth',
        'js/tools/env-manager.js': 'env',
        'js/tools/feedback.js': 'feedback',
        'js/tools/festival.js': 'festival',
        'js/tools/file-tools.js': 'filetools',
        'js/tools/file-search.js': 'filetools',
        'js/tools/file-unlock.js': 'fileunlock',
        'js/tools/hash.js': 'hash',
        'js/tools/json-regex.js': 'jsonregex',
        'js/tools/jwt-debug.js': 'jwt',
        'js/tools/lan-scan.js': 'lanscan',
        'js/tools/launch.js': 'launch',
        'js/tools/life.js': 'life',
        'js/tools/link-doctor.js': 'linkdoctor',
        'js/tools/media/audio-cut.js': 'audiocut',
        'js/tools/media/av-convert.js': 'avconvert',
        'js/tools/media/av-info.js': 'avinfo',
        'js/tools/media/batch-ocr.js': 'batchocr',
        'js/tools/media/exif-view.js': 'exif',
        'js/tools/media/ffmpeg-setup.js': 'ffmpegsetup',
        'js/tools/media/img-batch.js': 'imgbatch',
        'js/tools/media/img-compress.js': 'imgcompress',
        'js/tools/media/img-dedup.js': 'imgdedup',
        'js/tools/media/img-scramble.js': 'imgscramble',
        'js/tools/media/img-stitch.js': 'imgstitch',
        'js/tools/media/img-watermark.js': 'imgwatermark',
        'js/tools/media/screen-rec.js': 'screenrec',
        'js/tools/media/screenshot-ocr.js': 'screenshotocr',
        'js/tools/media/snip-tool.js': 'snip',
        'js/tools/media/video-frames.js': 'videoframes',
        'js/tools/media/video-press.js': 'videopress',
        'js/tools/media/video-trim.js': 'videotrim',
        'js/tools/mojibake-fix.js': 'mojibake',
        'js/tools/net-tools.js': 'nettools',
        'js/tools/net-extra.js': 'nettools',
        'js/tools/office.js': 'office',
        'js/tools/office-text.js': 'office',
        'js/tools/op-history.js': 'ophistory',
        'js/tools/open-check.js': 'opencheck',
        'js/tools/pdf-pages.js': 'pdfpages',
        'js/tools/pdf-plus.js': 'pdfplus',
        'js/tools/qr.js': 'qr',
        'js/tools/security.js': 'security',
        'js/tools/subnet-calc.js': 'subnet',
        'js/tools/sys-tools.js': 'systools',
        'js/tools/sys-extra.js': 'systools',
        'js/tools/target-size.js': 'targetsize',
        'js/tools/text-codec.js': 'codec',
        'js/tools/text-tools.js': 'texttools',
        'js/tools/local-notes.js': 'texttools',
        'js/tools/win-layout.js': 'winlayout',
    };
    const EXTRA_DEPS = {
        'js/tools/sys-tools.js': ['lib/startup-advice.js', 'lib/autostart-extra.js', 'lib/op-journal.js', 'js/op-journal.js', 'lib/sys-format.js'],
        'js/tools/sys-extra.js': ['lib/op-journal.js', 'js/op-journal.js'],
        'js/tools/chain.js': ['lib/safe-name.js'],
        'js/tools/net-tools.js': ['lib/op-journal.js', 'js/op-journal.js', 'lib/net-diagnose.js', 'lib/safe-name.js'],
        'js/tools/net-extra.js': ['lib/op-journal.js', 'js/op-journal.js', 'lib/safe-name.js'],
        'js/tools/app-library.js': ['lib/app-groups.js', 'lib/app-catalog.js', 'lib/intent-catalog.js', 'js/intent-ui.js'],
        'js/tools/feedback.js': ['lib/diag-report.js'],
        'js/tools/op-history.js': ['lib/op-journal.js', 'js/op-journal.js'],
        'js/tools/file-tools.js': ['lib/dedupe-delete.js', 'lib/csv-table.js', 'lib/file-tools-util.js', 'lib/exif.js', 'lib/fail-text.js'],
        'js/tools/media/exif-view.js': ['lib/exif.js'],
        'js/tools/media/batch-ocr.js': ['lib/ocr-guard.js'],
        'js/tools/media/screenshot-ocr.js': ['lib/ocr-guard.js'],
        'js/tools/media/img-compress.js': ['lib/img-pick.js'],
        'js/tools/media/video-press.js': ['lib/presets.js'],
        'js/tools/media/video-frames.js': ['lib/ts-sniff.js'],
        'js/tools/media/video-trim.js': ['lib/ts-sniff.js'],
        'js/tools/target-size.js': ['lib/ts-sniff.js'],
        'js/tools/festival.js': ['lib/holidays.js'],
        'js/tools/json-regex.js': ['lib/yaml-codec.js', 'lib/toml-codec.js', 'lib/jsonpath.js', 'lib/csv-table.js', 'js/ui-pane.js'],
        'js/tools/jwt-debug.js': ['lib/jwt-debug.js', 'js/ui-pane.js'],
        'js/tools/subnet-calc.js': ['lib/subnet-calc.js'],
        'js/tools/cron-parser.js': ['lib/cron-expr.js', 'js/ui-pane.js'],
        'js/tools/dev.js': ['lib/color-utils.js'],
        'js/tools/diff3.js': ['lib/diff3-align.js'],
        'js/tools/text-codec.js': ['lib/text-codec-pure.js', 'js/ui-pane.js'],
        'js/tools/text-tools.js': ['lib/csv-table.js', 'lib/text-tools-pure.js', 'js/ui-pane.js'],
        'js/tools/convert.js': ['lib/convert-pure.js', 'js/ui-pane.js'],
        'js/tools/local-notes.js': ['lib/safe-name.js'],
        'js/tools/security.js': ['lib/sensitive.js'],
        'js/tools/office.js': ['lib/time-stamp.js', 'lib/pdf-range.js'],
        'js/tools/media/screen-rec.js': ['lib/time-stamp.js'],
    };
    function depsFor(file) {
        const deps = [];
        if (file === 'js/tools/target-size.js' ||
            (file.startsWith('js/tools/media/') && file !== 'js/tools/media/shared.js')) {
            deps.push('js/tools/media/shared.js');
        }
        if (file === 'js/tools/file-tools.js' || file === 'js/tools/file-search.js' || file === 'js/tools/file-unlock.js') {
            deps.push('js/tools/archive-tools.js');
        }
        if (file === 'js/tools/file-tools.js' || file === 'js/tools/json-regex.js') {
            deps.push('lib/regex-worker.js');
        }
        if (EXTRA_DEPS[file])
            deps.push(...EXTRA_DEPS[file]);
        return deps;
    }
    function dictFor(file) {
        const domain = DOMAIN_FOR_FILE[file];
        if (!domain)
            return '';
        const lang = (w.i18n && w.i18n.lang) || 'zh';
        return lang === 'en' ? 'js/tools/i18n/' + domain + '.js' : '';
    }
    function loadOne(file) {
        if (loaded.has(file))
            return loaded.get(file);
        const p = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = file;
            s.async = false;
            s.onload = () => resolve();
            s.onerror = () => {
                if (s.parentNode)
                    s.parentNode.removeChild(s);
                loaded.delete(file);
                reject(new Error('工具脚本加载失败：' + file));
            };
            (document.head || document.documentElement).appendChild(s);
        });
        loaded.set(file, p);
        return p;
    }
    let coreOpsReady = null;
    function ensureCoreOps() {
        if (w.DropOpen && w.ClipActions && w.InputHub && w.PasteDrop)
            return Promise.resolve();
        if (!w.LazyLib || typeof w.LazyLib.ensure !== 'function')
            return Promise.resolve();
        if (!coreOpsReady) {
            coreOpsReady = w.LazyLib.ensure('dropOps').then(() => undefined).catch((e) => {
                coreOpsReady = null;
                console.warn('drop ops load failed', e && e.message ? e.message : e);
            });
        }
        return coreOpsReady;
    }
    let toolUiSupportReady = null;
    function ensureToolUiSupport() {
        if (w.UiFiles && w.ResultActions && w.A11yEnhance)
            return Promise.resolve();
        if (!w.LazyLib || typeof w.LazyLib.ensure !== 'function')
            return Promise.resolve();
        if (!toolUiSupportReady) {
            toolUiSupportReady = w.LazyLib.ensure('toolUiSupport').then(() => undefined).catch((e) => {
                toolUiSupportReady = null;
                console.warn('tool ui support load failed', e && e.message ? e.message : e);
            });
        }
        return toolUiSupportReady;
    }
    function ensureZhDict() {
        if (!w.i18n || w.i18n.lang !== 'zh' || typeof w.i18n.ensureZh !== 'function')
            return Promise.resolve();
        return w.i18n.ensureZh().then(() => undefined).catch((e) => {
            const em = e;
            console.warn('zh dict load failed', em && em.message ? em.message : e);
        });
    }
    async function ensure(file) {
        if (!file)
            return;
        await Promise.all([ensureZhDict(), ensureCoreOps(), ensureToolUiSupport()]);
        if (!w.UiTable && file !== 'lib/ui-table.js')
            await loadOne('lib/ui-table.js');
        const deps = depsFor(file);
        if (!deps.length) {
            const dict = dictFor(file);
            if (dict)
                await loadOne(dict);
            await loadOne(file);
            return;
        }
        const jobs = deps.map((dep) => ensure(dep));
        const dict = dictFor(file);
        if (dict)
            jobs.push(loadOne(dict));
        await Promise.all(jobs);
        await loadOne(file);
    }
    w.ToolLoader = { ensure, preload: ensure, depsFor, dictFor, DOMAIN_FOR_FILE };
})();
