'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["IntentCatalog"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.INTENTS = exports.GUIDES = void 0;
  exports.normalizeText = normalizeText;
  exports.search = search;
  exports.get = get;
  exports.guideOf = guideOf;
  exports.all = all;
  exports.allGuides = allGuides;
  exports.hasSharedExactAlias = hasSharedExactAlias;
  exports.GUIDES = [
      {
          id: 'jianying',
          nameZh: '剪映专业版', nameEn: 'Jianying Pro',
          url: 'https://www.jianying.com/',
          kind: 'website',
          summaryZh: '常用的视频剪辑软件，带自动字幕、配音和模板，适合做完整视频。',
          summaryEn: 'Popular video editor with auto captions, voiceover and templates for full video projects.',
          reqZh: '从官网下载安装；部分字幕、配音或导出功能可能需要登录或开通会员，以官网说明为准。',
          reqEn: 'Download from the official site; some caption, voiceover or export features may require an account or paid plan.',
      },
      {
          id: 'gpt-sovits',
          nameZh: 'GPT-SoVITS', nameEn: 'GPT-SoVITS',
          url: 'https://github.com/RVC-Boss/GPT-SoVITS',
          kind: 'source',
          summaryZh: '开源语音合成与声音克隆项目，可用少量素材训练声音并生成语音。',
          summaryEn: 'Open-source speech synthesis and voice cloning project that can train a voice from a small sample.',
          reqZh: '需要 Python、独立显卡（推荐 NVIDIA）和手动下载模型；这里只提供官方仓库和部署文档入口，不能一键安装。',
          reqEn: 'Requires Python, a dedicated GPU (NVIDIA recommended) and manual model setup; this only links to the official repo and docs, not a one-click install.',
      },
      {
          id: 'cosyvoice',
          nameZh: 'CosyVoice', nameEn: 'CosyVoice',
          url: 'https://github.com/FunAudioLLM/CosyVoice',
          kind: 'source',
          summaryZh: '开源语音生成项目，支持多语言语音合成和声音克隆。',
          summaryEn: 'Open-source speech generation project supporting multilingual synthesis and voice cloning.',
          reqZh: '需要 Python、独立显卡和模型文件，按官方仓库说明部署；不做一键安装。',
          reqEn: 'Requires Python, a dedicated GPU and model files; follow the official repository setup guide, not a one-click install.',
      },
      {
          id: 'index-tts',
          nameZh: 'IndexTTS', nameEn: 'IndexTTS',
          url: 'https://github.com/index-tts/index-tts',
          kind: 'source',
          summaryZh: '开源语音合成模型项目，支持中文语音生成和音色参考。',
          summaryEn: 'Open-source text-to-speech model project supporting Chinese speech generation and voice references.',
          reqZh: '需要 Python、独立显卡和模型文件；只提供官方仓库入口，部署门槛偏高。',
          reqEn: 'Requires Python, a dedicated GPU and model files; only the official repository link is provided and setup is advanced.',
      },
  ];
  exports.INTENTS = [
      {
          id: 'vocal-remover',
          titleZh: '人声分离 / 提取伴奏',
          titleEn: 'Vocal removal / Karaoke track',
          aliases: ['人声分离', '提取伴奏', '伴奏提取', '伴奏分离', '去人声', '去掉人声', '人声伴奏分离', 'k歌伴奏', '分轨', 'vocal remover', 'remove vocals', 'stem separation', 'uvr', 'ultimate vocal remover'],
          entries: [
              { appId: 'uvr', reasonZh: '免费软件，能用人声分离模型把歌曲分成两条音轨。', reasonEn: 'Free app that uses vocal-removal models to split a song into separate tracks.' },
          ],
      },
      {
          id: 'tts', family: 'voice-gen',
          titleZh: '文字转语音（朗读）',
          titleEn: 'Text to speech (read aloud)',
          aliases: ['文字转语音', '文本转语音', '语音朗读', '朗读文字', 'tts', 'text to speech', '语音生成', 'voice generation'],
          entries: [
              { appId: 'balabolka', reasonZh: '轻量免费，直接用 Windows 自带语音朗读或保存成音频。', reasonEn: 'Lightweight and free; reads text aloud or saves audio with built-in Windows voices.' },
          ],
      },
      {
          id: 'ai-voice', family: 'voice-gen',
          titleZh: 'AI 配音 / 语音合成',
          titleEn: 'AI voiceover / Speech synthesis',
          aliases: ['ai配音', '语音合成', 'ai语音', 'ai语音生成', '语音生成工具', '语音生成', 'voice generation', 'ai voice', 'ai voiceover'],
          entries: [
              { guideId: 'gpt-sovits', reasonZh: '开源方案里中文资料较多，适合愿意折腾的用户。', reasonEn: 'Popular open-source option with plenty of Chinese guides for users who like to tinker.' },
              { guideId: 'cosyvoice', reasonZh: '开源语音生成项目，支持多语言合成。', reasonEn: 'Open-source speech generation project with multilingual synthesis.' },
              { guideId: 'index-tts', reasonZh: '另一个开源中文语音合成选择。', reasonEn: 'Another open-source Chinese speech synthesis option.' },
          ],
          warningZh: '这类开源项目需要自己部署 Python 和模型，不是装完就能用的普通软件。',
          warningEn: 'These open-source projects need Python and model setup; they are not ordinary install-and-run apps.',
      },
      {
          id: 'voice-clone', family: 'voice-gen',
          titleZh: '声音克隆',
          titleEn: 'Voice cloning',
          aliases: ['声音克隆', '克隆声音', '声音复刻', '复刻声音', '声音生成', '语音生成', 'voice clone', 'voice cloning'],
          entries: [
              { guideId: 'gpt-sovits', reasonZh: '支持用少量录音训练目标音色，社区教程较多。', reasonEn: 'Can train a target voice from a small sample and has many community guides.' },
              { guideId: 'cosyvoice', reasonZh: '支持声音克隆和多语言合成。', reasonEn: 'Supports voice cloning and multilingual synthesis.' },
              { guideId: 'index-tts', reasonZh: '可参考音色生成中文语音。', reasonEn: 'Generates Chinese speech with a reference voice.' },
          ],
          warningZh: '只能使用本人或已经获得明确授权的声音；不得用克隆声音冒充他人、诈骗或制作虚假内容。',
          warningEn: 'Only use your own voice or voices you have explicit permission to use; never impersonate or mislead others.',
      },
      {
          id: 'speech-to-text',
          titleZh: '语音转文字 / 自动字幕',
          titleEn: 'Speech to text / Captions',
          aliases: ['语音转文字', '录音转文字', '语音识别', '自动字幕', '字幕生成', '字幕识别', '转写', 'speech to text', 'transcription', 'subtitles'],
          entries: [
              { appId: 'buzz', reasonZh: '免费开源，可离线把录音或视频转成文字和字幕。', reasonEn: 'Free and open source; transcribes audio or video offline into text and captions.' },
              { guideId: 'jianying', reasonZh: '需要顺便剪视频、给字幕排版时可以用剪映。', reasonEn: 'Use Jianying when you also need video editing and styled captions.' },
          ],
      },
      {
          id: 'video-edit',
          titleZh: '视频剪辑 / 图文成片',
          titleEn: 'Video editing',
          aliases: ['视频剪辑', '剪辑视频', '剪视频', '剪映', '视频加字幕', '视频配音', '图文成片', 'video editing', 'video editor'],
          entries: [
              { guideId: 'jianying', reasonZh: '常用的国产剪辑软件，字幕、配音和模板比较齐全。', reasonEn: 'Popular editor with captions, voiceover and templates.' },
          ],
      },
      {
          id: 'live-recording',
          titleZh: '直播 / 多场景录屏',
          titleEn: 'Live streaming / Screen recording',
          aliases: ['直播', '推流', '直播软件', '录屏', '多场景录屏', '录屏软件', 'obs', 'obs studio', 'screen recording', 'live streaming'],
          entries: [
              { appId: 'obs', reasonZh: '免费开源，支持游戏画面、窗口、摄像头和多场景切换。', reasonEn: 'Free and open source with game, window, webcam and multi-scene capture.' },
          ],
      },
      {
          id: 'boot-usb',
          titleZh: '制作 U 盘启动盘',
          titleEn: 'Bootable USB drive',
          aliases: ['u盘启动盘', '启动盘', 'u盘装系统', '制作启动盘', '装机u盘', 'rufus', 'bootable usb', 'windows安装盘', '系统盘制作'],
          entries: [
              { appId: 'rufus', reasonZh: '体积很小，写入 Windows 或 Linux 安装镜像很直接。', reasonEn: 'Tiny app that writes Windows or Linux installer images to a USB drive.' },
          ],
          warningZh: '制作启动盘会清空所选 U 盘里的全部数据，操作前请备份并确认盘符。',
          warningEn: 'Creating a bootable USB erases all data on the selected drive; back it up and confirm the drive first.',
      },
      {
          id: 'pdf-edit',
          titleZh: 'PDF 编辑 / 扫描件识别',
          titleEn: 'PDF editing / OCR',
          aliases: ['pdf编辑', 'pdf修改', '编辑pdf', 'pdf合并', 'pdf拆分', 'pdf压缩', '扫描件ocr', '扫描件识别', 'pdf24', 'pdf editor', 'edit pdf'],
          entries: [
              { appId: 'pdf24', reasonZh: '免费离线，集成了合并、拆分、压缩、编辑和 OCR。', reasonEn: 'Free and offline, bundling merge, split, compress, edit and OCR tools.' },
          ],
      },
      {
          id: 'image-upscale',
          titleZh: '图片超分 / 修复清晰度',
          titleEn: 'Image upscaling / Restore',
          aliases: ['图片超分', '图片变清晰', '放大图片', '图片无损放大', '图片修复', '老照片修复', '图片清晰度', 'upscayl', 'upscale image', 'super resolution'],
          entries: [
              { appId: 'upscayl', reasonZh: '免费开源，用本地模型把小图或模糊图放大。', reasonEn: 'Free and open source; enlarges small or blurry images with local models.' },
          ],
      },
      {
          id: 'ebook',
          titleZh: '电子书管理 / 格式转换',
          titleEn: 'E-book manager / Converter',
          aliases: ['电子书管理', '电子书转换', '电子书格式转换', 'epub转换', 'mobi转换', 'azw3', 'calibre', 'ebook converter'],
          entries: [
              { appId: 'calibre', reasonZh: '免费开源，支持 EPUB、MOBI、AZW3 等常见电子书格式。', reasonEn: 'Free and open source, supporting EPUB, MOBI, AZW3 and other common e-book formats.' },
          ],
      },
      {
          id: 'virtual-machine',
          titleZh: '虚拟机',
          titleEn: 'Virtual machine',
          aliases: ['虚拟机', 'virtualbox', 'vmware', '装linux', '体验linux', '运行另一个系统', 'virtual machine'],
          entries: [
              { appId: 'virtualbox', reasonZh: '免费开源，可在电脑里运行另一个 Windows 或 Linux。', reasonEn: 'Free and open source; runs another Windows or Linux system on your PC.' },
          ],
          warningZh: '使用前需要在 BIOS 或系统设置里开启 CPU 虚拟化。',
          warningEn: 'CPU virtualization must be enabled in BIOS or system settings first.',
      },
      {
          id: 'sync-backup',
          titleZh: '文件夹同步 / 备份',
          titleEn: 'Folder sync / Backup',
          aliases: ['文件夹同步', '自动备份', '同步文件夹', '备份软件', '文件同步', 'freefilesync', 'folder sync', 'backup software'],
          entries: [
              { appId: 'freefilesync', reasonZh: '免费开源，同步前会先比较两边差异。', reasonEn: 'Free and open source; compares both folders before syncing.' },
          ],
          warningZh: '镜像同步会删除目标里多出来的文件，第一次使用前请备份重要资料。',
          warningEn: 'Mirror sync deletes extra files on the target side; back up important data before first use.',
      },
      {
          id: 'file-recovery',
          titleZh: '误删文件恢复',
          titleEn: 'Deleted file recovery',
          aliases: ['文件恢复', '数据恢复', '误删文件', '误删照片', '恢复误删', 'u盘数据恢复', 'recuva', 'file recovery', 'recover deleted files'],
          entries: [
              { appId: 'recuva', reasonZh: '免费，可扫描并尝试恢复误删的文件和照片。', reasonEn: 'Free tool that scans and attempts to restore deleted files and photos.' },
          ],
          warningZh: '发现误删后请立刻停止往原盘写入数据；恢复成功率取决于磁盘情况，不能保证找回。',
          warningEn: 'Stop writing to the original drive immediately; recovery is not guaranteed.',
      },
  ];
  const GUIDE_MAP = exports.GUIDES.reduce((out, g) => {
      out[g.id] = g;
      return out;
  }, {});
  function normalizeText(input) {
      return String(input == null ? '' : input).toLowerCase().replace(/[\s，。,.!！?？、/\\_\-:：;；()（）【】\[\]“”"']+/g, '');
  }
  function scoreIntent(query, intent) {
      let best = 0;
      let matched = '';
      for (const raw of intent.aliases) {
          const alias = normalizeText(raw);
          if (!alias)
              continue;
          let score = 0;
          if (alias === query)
              score = 100;
          else if (query.includes(alias))
              score = 80 + Math.min(alias.length, 10);
          else if (alias.includes(query))
              score = 60 + Math.min(query.length, 10);
          if (score > best) {
              best = score;
              matched = raw;
          }
      }
      return best > 0 ? { intent, matchedAlias: matched, score: best } : null;
  }
  function search(query, limit = 3) {
      const q = normalizeText(query);
      if (q.length < 2)
          return [];
      const hits = [];
      for (const intent of exports.INTENTS) {
          const hit = scoreIntent(q, intent);
          if (hit)
              hits.push(hit);
      }
      hits.sort((a, b) => b.score - a.score);
      const exact = hits.filter((m) => m.score === 100);
      const picked = exact.length ? exact : hits;
      const max = limit > 0 ? Math.min(Math.floor(limit), 6) : 3;
      return picked.slice(0, max);
  }
  function get(id) {
      const key = String(id || '');
      return exports.INTENTS.find((i) => i.id === key) || null;
  }
  function guideOf(id) {
      const key = String(id || '');
      return Object.prototype.hasOwnProperty.call(GUIDE_MAP, key) ? GUIDE_MAP[key] : null;
  }
  function all() { return exports.INTENTS.slice(); }
  function allGuides() { return exports.GUIDES.slice(); }
  function hasSharedExactAlias(matches, query) {
      if (!Array.isArray(matches) || matches.length < 2)
          return false;
      const q = normalizeText(query);
      const family = matches[0].intent.family;
      if (!family)
          return false;
      return matches.every((m) => m.intent.family === family && m.matchedAlias && normalizeText(m.matchedAlias) === q);
  }

  return exports;
});
