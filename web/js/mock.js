/* XPlayer Mock Data, Repository & Mock Player State Machine
 * Strictly follows docs/播放器-UI设计文档.md §8 Data Contract & §14 Engine Boundary.
 * Engine session can swap window.XPlayerRepo and window.XPlayerPlayer without touching UI code.
 */
(function (global) {
  "use strict";

  function hashString(str) {
    var h = 2166136261;
    var s = String(str || "");
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function hashColorIndex(str) {
    return hashString(str) % 6;
  }

  function buildWordLine(startMs, text, tr, charDurMs) {
    var chars = Array.from(text);
    var words = [];
    var cursor = startMs;
    var step = charDurMs || 260;
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      var d = ch === " " || ch === "，" || ch === "、" ? Math.round(step * 0.55) : step;
      words.push({ t: cursor, d: d, w: ch });
      cursor += d;
    }
    return { t: startMs, text: text, tr: tr || null, words: words };
  }

  // Curated Artists (12)
  var ARTISTS_SEED = [
    { id: "a_01", name: "周杰伦", coverId: "av_01" },
    { id: "a_02", name: "草东没有派对", coverId: "av_02" },
    { id: "a_03", name: "米津玄师", coverId: "av_03" },
    { id: "a_04", name: "陈奕迅", coverId: "av_04" },
    { id: "a_05", name: "坂本龙一", coverId: "av_05" },
    { id: "a_06", name: "落日飞车", coverId: "av_06" },
    { id: "a_07", name: "万能青年旅店", coverId: null },
    { id: "a_08", name: "久石让", coverId: "av_08" },
    { id: "a_09", name: "王菲", coverId: "av_09" },
    { id: "a_10", name: "宇多田光", coverId: "av_10" },
    { id: "a_11", name: "孙燕姿", coverId: null },
    { id: "a_12", name: "窦唯", coverId: "av_12" }
  ];

  // Curated Albums (24 — mix of coverId present and null to exercise gradient fallback)
  var ALBUMS_SEED = [
    { id: "al_01", title: "十一月的萧邦", artistId: "a_01", year: 2005, coverId: "cv_01" },
    { id: "al_02", title: "丑奴儿", artistId: "a_02", year: 2016, coverId: "cv_02" },
    { id: "al_03", title: "STRAY SHEEP", artistId: "a_03", year: 2020, coverId: "cv_03" },
    { id: "al_04", title: "What's Going On...?", artistId: "a_04", year: 2006, coverId: "cv_04" },
    { id: "al_05", title: "依然范特西", artistId: "a_01", year: 2006, coverId: "cv_05" },
    { id: "al_06", title: "1996", artistId: "a_05", year: 1996, coverId: "cv_06" },
    { id: "al_07", title: "Jinji Kikko", artistId: "a_06", year: 2016, coverId: null },
    { id: "al_08", title: "冀西南林路行", artistId: "a_07", year: 2020, coverId: "cv_08" },
    { id: "al_09", title: "叶惠美", artistId: "a_01", year: 2003, coverId: "cv_09" },
    { id: "al_10", title: "U-87", artistId: "a_04", year: 2005, coverId: null },
    { id: "al_11", title: "千与千寻 原声带", artistId: "a_08", year: 2001, coverId: "cv_11" },
    { id: "al_12", title: "寓言", artistId: "a_09", year: 2000, coverId: "cv_12" },
    { id: "al_13", title: "First Love", artistId: "a_10", year: 1999, coverId: "cv_13" },
    { id: "al_14", title: "我要的幸福", artistId: "a_11", year: 2000, coverId: null },
    { id: "al_15", title: "黑梦", artistId: "a_12", year: 1994, coverId: "cv_15" },
    { id: "al_16", title: "瓦合", artistId: "a_02", year: 2023, coverId: "cv_16" },
    { id: "al_17", title: "BOOTLEG", artistId: "a_03", year: 2017, coverId: "cv_17" },
    { id: "al_18", title: "async", artistId: "a_05", year: 2017, coverId: null },
    { id: "al_19", title: "Cassa Nova", artistId: "a_06", year: 2018, coverId: "cv_19" },
    { id: "al_20", title: "万能青年旅店", artistId: "a_07", year: 2010, coverId: "cv_20" },
    { id: "al_21", title: "菊次郎的夏天", artistId: "a_08", year: 1999, coverId: "cv_21" },
    { id: "al_22", title: "浮躁", artistId: "a_09", year: 1996, coverId: null },
    { id: "al_23", title: "BAD MODE", artistId: "a_10", year: 2022, coverId: "cv_23" },
    { id: "al_24", title: "风筝", artistId: "a_11", year: 2001, coverId: "cv_24" }
  ];

  var artistById = Object.create(null);
  ARTISTS_SEED.forEach(function (a) {
    artistById[a.id] = {
      id: a.id,
      name: a.name,
      albumCount: 0,
      trackCount: 0,
      coverId: a.coverId
    };
  });

  var albumById = Object.create(null);
  ALBUMS_SEED.forEach(function (al) {
    var artist = artistById[al.artistId];
    albumById[al.id] = {
      id: al.id,
      title: al.title,
      artist: artist.name,
      artistId: al.artistId,
      year: al.year,
      coverId: al.coverId,
      trackCount: 0,
      durationMs: 0
    };
    artist.albumCount += 1;
  });

  // Featured hero tracks with rich lyrics and edge cases
  var FEATURED_TRACKS = [
    {
      id: "t_0001", title: "夜曲", artistId: "a_01", albumId: "al_01", trackNo: 1,
      durationMs: 226000, format: "FLAC", bitrate: 980, sampleRate: 44100,
      path: "D:\\Music\\周杰伦\\十一月的萧邦\\01 夜曲.flac"
    },
    {
      id: "t_0002", title: "山海", artistId: "a_02", albumId: "al_02", trackNo: 4,
      durationMs: 251000, format: "FLAC", bitrate: 942, sampleRate: 44100,
      path: "D:\\Music\\草东没有派对\\丑奴儿\\04 山海.flac"
    },
    {
      id: "t_0003", title: "Lemon", artistId: "a_03", albumId: "al_03", trackNo: 2,
      durationMs: 255000, format: "FLAC", bitrate: 1580, sampleRate: 96000,
      path: "D:\\Music\\米津玄师\\STRAY SHEEP\\02 Lemon.flac"
    },
    {
      id: "t_0004", title: "富士山下", artistId: "a_04", albumId: "al_04", trackNo: 3,
      durationMs: 259000, format: "ALAC", bitrate: 912, sampleRate: 44100,
      path: "D:\\Music\\陈奕迅\\What's Going On\\03 富士山下.m4a"
    },
    {
      id: "t_0005", title: "夜的第七章", artistId: "a_01", albumId: "al_05", trackNo: 1,
      durationMs: 228000, format: "FLAC", bitrate: 960, sampleRate: 44100,
      path: "E:\\ExternalArchive\\周杰伦\\依然范特西\\01 夜的第七章.flac",
      missing: true
    },
    {
      id: "t_0006", title: "Merry Christmas Mr. Lawrence", artistId: "a_05", albumId: "al_06", trackNo: 1,
      durationMs: 288000, format: "FLAC", bitrate: 2450, sampleRate: 96000,
      path: "D:\\Music\\坂本龙一\\1996\\01 Merry Christmas Mr. Lawrence.flac"
    },
    {
      id: "t_0007", title: "My Jinji", artistId: "a_06", albumId: "al_07", trackNo: 1,
      durationMs: 392000, format: "FLAC", bitrate: 924, sampleRate: 44100,
      path: "D:\\Music\\落日飞车\\Jinji Kikko\\01 My Jinji.flac"
    },
    {
      id: "t_0008", title: "采石", artistId: "a_07", albumId: "al_08", trackNo: 3,
      durationMs: 315000, format: "FLAC", bitrate: 1024, sampleRate: 48000,
      path: "D:\\Music\\万能青年旅店\\冀西南林路行\\03 采石.flac"
    },
    {
      id: "t_0009", title: "晴天", artistId: "a_01", albumId: "al_09", trackNo: 3,
      durationMs: 269000, format: "FLAC", bitrate: 945, sampleRate: 44100,
      path: "D:\\Music\\周杰伦\\叶惠美\\03 晴天.flac"
    },
    {
      id: "t_0010", title: "浮夸", artistId: "a_04", albumId: "al_10", trackNo: 4,
      durationMs: 284000, format: "WAV", bitrate: 1411, sampleRate: 44100,
      path: "D:\\Music\\陈奕迅\\U-87\\04 浮夸.wav"
    },
    {
      id: "t_0011", title: "那个夏天 (One Summer's Day)", artistId: "a_08", albumId: "al_11", trackNo: 1,
      durationMs: 189000, format: "FLAC", bitrate: 890, sampleRate: 44100,
      path: "D:\\Music\\久石让\\千与千寻\\01 One Summer's Day.flac"
    },
    {
      id: "t_0012", title: "寒武纪", artistId: "a_09", albumId: "al_12", trackNo: 1,
      durationMs: 256000, format: "FLAC", bitrate: 960, sampleRate: 44100,
      path: "D:\\Music\\王菲\\寓言\\01 寒武纪.flac"
    },
    {
      id: "t_0013", title: "First Love", artistId: "a_10", albumId: "al_13", trackNo: 5,
      durationMs: 258000, format: "FLAC", bitrate: 1012, sampleRate: 48000,
      path: "D:\\Music\\宇多田光\\First Love\\05 First Love.flac"
    },
    {
      id: "t_0014", title: "天黑黑", artistId: "a_11", albumId: "al_14", trackNo: 2,
      durationMs: 239000, format: "MP3", bitrate: 320, sampleRate: 44100,
      path: "D:\\Music\\孙燕姿\\我要的幸福\\02 天黑黑.mp3"
    },
    {
      id: "t_0015", title: "高级动物", artistId: "a_12", albumId: "al_15", trackNo: 3,
      durationMs: 279000, format: "FLAC", bitrate: 880, sampleRate: 44100,
      path: "D:\\Music\\窦唯\\黑梦\\03 高级动物.flac"
    },
    {
      id: "t_0016", title: "缸", artistId: "a_02", albumId: "al_16", trackNo: 1,
      durationMs: 244000, format: "FLAC", bitrate: 932, sampleRate: 44100,
      path: "D:\\Music\\草东没有派对\\瓦合\\01 缸.flac"
    },
    {
      id: "t_0017", title: "打上花火", artistId: "a_03", albumId: "al_17", trackNo: 8,
      durationMs: 290000, format: "OPUS", bitrate: 256, sampleRate: 48000,
      path: "D:\\Music\\米津玄师\\BOOTLEG\\08 打上花火.opus"
    },
    {
      id: "t_0018", title: "andata", artistId: "a_05", albumId: "al_18", trackNo: 1,
      durationMs: 256000, format: "FLAC", bitrate: 1620, sampleRate: 96000,
      path: "E:\\ExternalArchive\\坂本龙一\\async\\01 andata.flac",
      missing: true
    },
    {
      id: "t_0019", title: "Slow", artistId: "a_06", albumId: "al_19", trackNo: 2,
      durationMs: 242000, format: "AAC", bitrate: 256, sampleRate: 44100,
      path: "D:\\Music\\落日飞车\\Cassa Nova\\02 Slow.m4a"
    },
    {
      id: "t_0020", title: "杀死那个石家庄人", artistId: "a_07", albumId: "al_20", trackNo: 8,
      durationMs: 344000, format: "FLAC", bitrate: 954, sampleRate: 44100,
      path: "D:\\Music\\万能青年旅店\\万能青年旅店\\08 杀死那个石家庄人.flac"
    },
    {
      id: "t_0021", title: "Summer", artistId: "a_08", albumId: "al_21", trackNo: 1,
      durationMs: 141000, format: "FLAC", bitrate: 865, sampleRate: 44100,
      path: "D:\\Music\\久石让\\菊次郎的夏天\\01 Summer.flac"
    },
    {
      id: "t_0022", title: "无常", artistId: "a_09", albumId: "al_22", trackNo: 2,
      durationMs: 155000, format: "FLAC", bitrate: 910, sampleRate: 44100,
      path: "D:\\Music\\王菲\\浮躁\\02 无常.flac"
    },
    {
      id: "t_0023", title: "One Last Kiss", artistId: "a_10", albumId: "al_23", trackNo: 4,
      durationMs: 250000, format: "FLAC", bitrate: 1480, sampleRate: 96000,
      path: "D:\\Music\\宇多田光\\BAD MODE\\04 One Last Kiss.flac"
    },
    {
      id: "t_0024", title: "绿光", artistId: "a_11", albumId: "al_24", trackNo: 1,
      durationMs: 198000, format: "MP3", bitrate: 320, sampleRate: 44100,
      path: "D:\\Music\\孙燕姿\\风筝\\01 绿光.mp3"
    }
  ];

  var TITLE_PREFIX = [
    "暮色", "旧港", "回声", "午夜", "雾岸", "微风", "星轨", "秋日",
    "冬雨", "长街", "光年", "灯塔", "海平线", "余烬", "白昼", "晚风",
    "静水", "落叶", "黎明", "林间", "远山", "晴空", "孤岛", "胶片"
  ];
  var TITLE_SUFFIX = [
    "独白", "序曲", "前奏", "漫游", "信笺", "行板", "素描", "夜航",
    "变奏", "随想", "纪事", "手记", "小调", "残响", "切片", "回望"
  ];
  var FORMATS = [
    { fmt: "FLAC", br: 940, sr: 44100, ext: "flac" },
    { fmt: "FLAC", br: 1560, sr: 96000, ext: "flac" },
    { fmt: "ALAC", br: 910, sr: 44100, ext: "m4a" },
    { fmt: "MP3", br: 320, sr: 44100, ext: "mp3" },
    { fmt: "OPUS", br: 256, sr: 48000, ext: "opus" },
    { fmt: "AAC", br: 256, sr: 44100, ext: "m4a" }
  ];

  // mock 只是「引擎 + 原型数据」：默认不再当作用户曲库（真实曲库由 library.js 接管，
  // 未就绪时显示载入中）。?mock=1 才启用这 5000 首假数据做虚拟滚动压测。
  var USE_MOCK = false;
  try {
    USE_MOCK = /(?:^|[?&])mock=1(?:&|$)/.test(global.location.search || "");
  } catch (e) { /* file:// 等场景忽略 */ }
  global.XPLAYER_USE_MOCK = USE_MOCK;

  // Generate 5,000 deterministic tracks for 60fps virtual scroll benchmark
  // 只有 ?mock=1（压测模式）才真的生成；正常启动由 library.js 接管曲库，
  // 生成这 5000 首纯属白烧（实测约 30ms 主线程 + ~1.8MB 堆）。
  var TOTAL_TRACKS = USE_MOCK ? 5000 : 0;
  var TRACKS = new Array(TOTAL_TRACKS);
  var trackById = Object.create(null);
  var baseAdded = 1732900000000;

  for (var i = 0; i < TOTAL_TRACKS; i++) {
    var t;
    if (i < FEATURED_TRACKS.length) {
      var f = FEATURED_TRACKS[i];
      var fArtist = artistById[f.artistId];
      var fAlbum = albumById[f.albumId];
      t = {
        id: f.id,
        title: f.title,
        artist: fArtist.name,
        artistId: f.artistId,
        album: fAlbum.title,
        albumId: f.albumId,
        albumArtist: fArtist.name,
        trackNo: f.trackNo,
        discNo: 1,
        year: fAlbum.year,
        durationMs: f.durationMs,
        format: f.format,
        bitrate: f.bitrate,
        sampleRate: f.sampleRate,
        coverId: fAlbum.coverId,
        path: f.path,
        addedAt: baseAdded - i * 3600000,
        source: "local",
        missing: Boolean(f.missing)
      };
    } else {
      var alObj = albumById[ALBUMS_SEED[i % ALBUMS_SEED.length].id];
      var arObj = artistById[alObj.artistId];
      var pIdx = (i * 7 + 3) % TITLE_PREFIX.length;
      var sIdx = (i * 11 + 5) % TITLE_SUFFIX.length;
      var fmtInfo = FORMATS[i % FORMATS.length];
      var seq = Math.floor(i / ALBUMS_SEED.length) + 1;
      var durMs = (165 + ((i * 37) % 190)) * 1000;
      var title = TITLE_PREFIX[pIdx] + TITLE_SUFFIX[sIdx] + (seq > 1 ? " · " + seq : "");
      var id = "t_" + String(i + 1).padStart(4, "0");
      var isMissing = i === 38 || i === 127;
      t = {
        id: id,
        title: title,
        artist: arObj.name,
        artistId: arObj.id,
        album: alObj.title,
        albumId: alObj.id,
        albumArtist: arObj.name,
        trackNo: (i % 14) + 1,
        discNo: seq > 14 ? 2 : 1,
        year: alObj.year,
        durationMs: durMs,
        format: fmtInfo.fmt,
        bitrate: fmtInfo.br,
        sampleRate: fmtInfo.sr,
        coverId: alObj.coverId,
        path: (isMissing ? "E:\\ExternalArchive\\" : "D:\\Music\\") + arObj.name + "\\" + alObj.title + "\\" + String((i % 14) + 1).padStart(2, "0") + " " + title + "." + fmtInfo.ext,
        addedAt: baseAdded - i * 1800000,
        source: i % 17 === 0 ? "subsonic" : "local",
        missing: isMissing
      };
    }

    TRACKS[i] = t;
    trackById[t.id] = t;
    albumById[t.albumId].trackCount += 1;
    albumById[t.albumId].durationMs += t.durationMs;
    artistById[t.artistId].trackCount += 1;
  }

  var ALBUMS = ALBUMS_SEED.map(function (a) { return albumById[a.id]; });
  var ARTISTS = ARTISTS_SEED.map(function (a) { return artistById[a.id]; });

  // Playlists (4 — includes 1 empty playlist for state verification)
  var PLAYLISTS = [
    {
      id: "pl_01",
      name: "深夜桌面循环",
      trackIds: ["t_0001", "t_0002", "t_0003", "t_0004", "t_0006", "t_0008", "t_0012", "t_0013"],
      createdAt: 1731000000000,
      updatedAt: 1732800000000
    },
    {
      id: "pl_02",
      name: "无损高解析试音",
      trackIds: ["t_0003", "t_0006", "t_0010", "t_0023", "t_0001", "t_0009"],
      createdAt: 1731200000000,
      updatedAt: 1732700000000
    },
    {
      id: "pl_03",
      name: "工作专注纯音",
      trackIds: ["t_0006", "t_0011", "t_0021", "t_0007"],
      createdAt: 1731500000000,
      updatedAt: 1732600000000
    },
    {
      id: "pl_04",
      name: "待整理收藏",
      trackIds: [],
      createdAt: 1732000000000,
      updatedAt: 1732000000000
    }
  ];

  // Lyrics Bank (3 word-level with translation + 1 line-only LRC + instrumental/no-lyric)
  var LYRICS = {
    t_0001: {
      offsetMs: 0,
      synced: true,
      hasWordLevel: true,
      lines: [
        buildWordLine(1200, "一群嗜血的蚂蚁被腐肉所吸引", "A swarm of bloodthirsty ants drawn to the fallen", 240),
        buildWordLine(5600, "我面无表情看孤独的风景", "Expressionless, watching the solitary skyline", 260),
        buildWordLine(9800, "失去你爱恨开始分明", "Losing you made love and sorrow unmistakable", 290),
        buildWordLine(13800, "失去你还有什么事好关心", "Without you, what else remains worth holding on to", 250),
        // >5s interlude gap between 17,500ms and 24,000ms to demonstrate interlude state!
        buildWordLine(24000, "当鸽子不再象征和平", "When doves no longer stand for peace", 300),
        buildWordLine(28200, "我终于被提醒广场上喂食的是秃鹰", "I am reminded it is vultures fed across the square", 230),
        buildWordLine(33200, "我用漂亮的押韵形容被掠夺一空的爱情", "I weave neat rhymes around a love stripped bare", 220),
        buildWordLine(38600, "啊 乌云开始遮蔽 夜色不干净", "Dark clouds gather, staining the quiet night", 260),
        buildWordLine(43400, "公园里葬礼的回音 在漫天飞行", "Echoes of a quiet farewell drift across the park", 250),
        buildWordLine(48400, "送你的白色玫瑰 在纯黑的环境凋零", "The white rose meant for you fades in pitch black", 240),
        buildWordLine(54000, "为你弹奏萧邦的夜曲 纪念我死去的爱情", "Playing Chopin's nocturne for the love I lost", 240),
        buildWordLine(59600, "跟夜风一样的声音 心碎得很好听", "Soft as the midnight breeze, a tender heartbreak", 250),
        buildWordLine(65000, "手在键盘敲很轻 我给的思念很小心", "Fingers light upon the keys, guarding every memory", 240),
        buildWordLine(70400, "你埋葬的地方叫幽冥", "The silent place where your memory rests", 310)
      ]
    },
    t_0002: {
      offsetMs: 0,
      synced: true,
      hasWordLevel: true,
      lines: [
        buildWordLine(1500, "我看着天真的我自己", "I look back at my younger naive self", 310),
        buildWordLine(6200, "出现在没有我的故事里", "Appearing inside a story without me", 290),
        buildWordLine(11000, "等待着我的回应", "Waiting quietly for my answer", 340),
        buildWordLine(16200, "一个为何至此的原因", "Searching for a reason we ended up here", 310),
        buildWordLine(21600, "他明白 他明白 我给不起", "He understands, he knows I cannot afford it", 280),
        buildWordLine(26800, "于是转身向山里走去", "So he turns around and walks into the mountains", 310),
        buildWordLine(32200, "他明白 他明白 我给不起", "He understands, he knows I cannot afford it", 280),
        buildWordLine(37400, "于是转身向大海走去", "So he turns around and walks toward the sea", 310),
        buildWordLine(43000, "我听见那少年的声音", "I hear the voice of that boy calling out", 300),
        buildWordLine(48400, "在还有未来的过去", "Back in a past that still held a future", 320)
      ]
    },
    t_0003: {
      offsetMs: 0,
      synced: true,
      hasWordLevel: true,
      lines: [
        buildWordLine(1400, "夢ならばどれほどよかったでしょう", "如果这一切都是梦该有多好", 240),
        buildWordLine(6200, "未だにあなたのことを夢にみる", "至今仍会在梦中与你相见", 260),
        buildWordLine(11200, "忘れた物を取りに帰るように", "就像回去取回遗忘之物般", 250),
        buildWordLine(16200, "古びた思い出の埃を払う", "轻轻拂去陈旧回忆上的尘埃", 270),
        buildWordLine(21600, "戻らない幸せがあることを", "有些幸福再也无法重来", 260),
        buildWordLine(26600, "最後にあなたが教えてくれた", "直到最后是你教会了我这件事", 260),
        buildWordLine(31800, "あの日の悲しみさえ あの日の苦しみさえ", "就连那日的悲伤 与那日的痛苦", 230),
        buildWordLine(37600, "そのすべてを愛してた あなたとともに", "连同你的一切 我都曾深爱过", 250)
      ]
    },
    // Line-level synced LRC ONLY (words: null, hasWordLevel: false)
    t_0004: {
      offsetMs: 0,
      synced: true,
      hasWordLevel: false,
      lines: [
        { t: 1200, text: "拦路雨偏似雪花 饮泣的你冻吗", tr: null, words: null },
        { t: 6800, text: "这风褛我给你磨到有襟花", tr: null, words: null },
        { t: 12200, text: "连调了职也不怕 怎么始终牵挂", tr: null, words: null },
        { t: 17800, text: "苦心选中今天想车你回家", tr: null, words: null },
        { t: 23400, text: "原谅我不再送花 伤口应要结疤", tr: null, words: null },
        { t: 29000, text: "花瓣铺满心里坟场才害怕", tr: null, words: null },
        { t: 34800, text: "谁都只得那双手 靠拥抱亦难任你拥有", tr: null, words: null },
        { t: 41200, text: "要拥有必先懂失去怎接受", tr: null, words: null },
        { t: 47200, text: "曾沿着雪路浪游 为何为好事泪流", tr: null, words: null },
        { t: 53400, text: "谁能凭爱意要富士山私有", tr: null, words: null }
      ]
    },
    // Instrumental — no lyrics
    t_0006: {
      offsetMs: 0,
      synced: false,
      hasWordLevel: false,
      lines: []
    },
    t_0011: {
      offsetMs: 0,
      synced: false,
      hasWordLevel: false,
      lines: []
    },
    t_0021: {
      offsetMs: 0,
      synced: false,
      hasWordLevel: false,
      lines: []
    }
  };

  // Fallback synthetic line-level lyric for other vocal tracks
  function generateDefaultLyric(track) {
    return {
      offsetMs: 0,
      synced: true,
      hasWordLevel: false,
      lines: [
        { t: 1800, text: track.title + " — " + track.artist, tr: null, words: null },
        { t: 7400, text: "夜色落在窗台，针尖滑过唱片纹路", tr: null, words: null },
        { t: 13600, text: "在无损声场里，时间放慢了脚步", tr: null, words: null },
        { t: 20000, text: "每一段旋律都保留着当时的温度", tr: null, words: null },
        { t: 26600, text: "听见风穿过旧街与沉默的建筑", tr: null, words: null },
        { t: 33200, text: "直到最后一个音符轻轻落幕", tr: null, words: null }
      ]
    };
  }

  // Library Directories for Settings (includes 1 broken external directory)
  var DIRECTORIES = [
    {
      id: "dir_01",
      path: "D:\\Music",
      type: "受管",
      status: "ok",
      trackCount: 4996
    },
    {
      id: "dir_02",
      path: "E:\\ExternalArchive",
      type: "外部",
      status: "broken",
      trackCount: 4
    },
    {
      id: "dir_03",
      path: "F:\\HiRes-FLAC",
      type: "外部",
      status: "ok",
      trackCount: 0
    }
  ];

  // 非压测模式：库里没有任何「原型数据」可泄漏（曲库由 library.js 接管；
  // 用户移除目录后也是空曲库，而不是这 5000 首/假歌单/假目录）。
  if (!USE_MOCK) {
    ALBUMS = [];
    ARTISTS = [];
    PLAYLISTS = [];
    LYRICS = {};
    DIRECTORIES = [];
  }

  // =========================================================
  // Repository Adapter (§14: UI talks ONLY through repo)
  // =========================================================
  var repo = {
    hashColorIndex: hashColorIndex,
    getTracks: function () { return TRACKS; },
    getTrack: function (id) { return trackById[id] || null; },
    getAlbums: function () { return ALBUMS; },
    getAlbum: function (id) { return albumById[id] || null; },
    getAlbumTracks: function (albumId) {
      return TRACKS.filter(function (t) { return t.albumId === albumId; })
        .sort(function (a, b) { return (a.discNo - b.discNo) || (a.trackNo - b.trackNo); });
    },
    getArtists: function () { return ARTISTS; },
    getArtist: function (id) { return artistById[id] || null; },
    getArtistTracks: function (artistId) {
      return TRACKS.filter(function (t) { return t.artistId === artistId; });
    },
    getArtistAlbums: function (artistId) {
      return ALBUMS.filter(function (al) { return al.artistId === artistId; });
    },
    getPlaylists: function () { return PLAYLISTS; },
    getPlaylist: function (id) {
      for (var i = 0; i < PLAYLISTS.length; i++) {
        if (PLAYLISTS[i].id === id) return PLAYLISTS[i];
      }
      return null;
    },
    createPlaylist: function (name) {
      var trimmed = String(name || "").trim();
      if (!trimmed) return null;
      var now = Date.now();
      var pl = {
        id: "pl_" + String(now).slice(-5),
        name: trimmed,
        trackIds: [],
        createdAt: now,
        updatedAt: now
      };
      PLAYLISTS.push(pl);
      return pl;
    },
    renamePlaylist: function (id, newName) {
      var pl = repo.getPlaylist(id);
      if (!pl || !String(newName || "").trim()) return false;
      pl.name = String(newName).trim();
      pl.updatedAt = Date.now();
      return true;
    },
    deletePlaylist: function (id) {
      var idx = PLAYLISTS.findIndex(function (p) { return p.id === id; });
      if (idx === -1) return false;
      PLAYLISTS.splice(idx, 1);
      return true;
    },
    addTrackToPlaylist: function (plId, trackId) {
      var pl = repo.getPlaylist(plId);
      if (!pl || !trackById[trackId]) return false;
      pl.trackIds.push(trackId);
      pl.updatedAt = Date.now();
      return true;
    },
    removeTrackFromPlaylist: function (plId, index) {
      var pl = repo.getPlaylist(plId);
      if (!pl || index < 0 || index >= pl.trackIds.length) return null;
      var removed = pl.trackIds.splice(index, 1)[0];
      pl.updatedAt = Date.now();
      return removed;
    },
    insertTrackInPlaylist: function (plId, index, trackId) {
      var pl = repo.getPlaylist(plId);
      if (!pl) return false;
      pl.trackIds.splice(Math.max(0, Math.min(index, pl.trackIds.length)), 0, trackId);
      pl.updatedAt = Date.now();
      return true;
    },
    reorderPlaylist: function (plId, fromIdx, toIdx) {
      var pl = repo.getPlaylist(plId);
      if (!pl || fromIdx === toIdx) return false;
      if (fromIdx < 0 || fromIdx >= pl.trackIds.length) return false;
      var item = pl.trackIds.splice(fromIdx, 1)[0];
      var target = Math.max(0, Math.min(toIdx, pl.trackIds.length));
      pl.trackIds.splice(target, 0, item);
      pl.updatedAt = Date.now();
      return true;
    },
    search: function (rawQuery) {
      var q = String(rawQuery || "").trim().toLowerCase();
      if (!q) return { tracks: [], albums: [], artists: [], playlists: [] };
      var matchedTracks = [];
      for (var i = 0; i < TRACKS.length; i++) {
        var tr = TRACKS[i];
        if (
          tr.title.toLowerCase().indexOf(q) !== -1 ||
          tr.artist.toLowerCase().indexOf(q) !== -1 ||
          tr.album.toLowerCase().indexOf(q) !== -1
        ) {
          matchedTracks.push(tr);
        }
      }
      var matchedAlbums = ALBUMS.filter(function (al) {
        return al.title.toLowerCase().indexOf(q) !== -1 || al.artist.toLowerCase().indexOf(q) !== -1;
      });
      var matchedArtists = ARTISTS.filter(function (ar) {
        return ar.name.toLowerCase().indexOf(q) !== -1;
      });
      var matchedPlaylists = PLAYLISTS.filter(function (pl) {
        return String(pl.name || "").toLowerCase().indexOf(q) !== -1;
      });
      return { tracks: matchedTracks, albums: matchedAlbums, artists: matchedArtists, playlists: matchedPlaylists };
    },
    getLyric: function (trackId) {
      if (Object.prototype.hasOwnProperty.call(LYRICS, trackId)) {
        return LYRICS[trackId];
      }
      var track = trackById[trackId];
      if (!track) return { lines: [], offsetMs: 0, synced: false, hasWordLevel: false };
      return generateDefaultLyric(track);
    },
    getDirectories: function () { return DIRECTORIES; },
    addDirectory: function (pathStr, type) {
      var p = String(pathStr || "").trim();
      if (!p) return null;
      var entry = {
        id: "dir_" + String(Date.now()).slice(-4),
        path: p,
        type: type || "外部",
        status: "ok",
        trackCount: 128
      };
      DIRECTORIES.push(entry);
      return entry;
    },
    recheckDirectory: function (id) {
      var d = DIRECTORIES.find(function (x) { return x.id === id; });
      if (!d) return null;
      d.status = "ok";
      return d;
    },
    removeDirectory: function (id) {
      var idx = DIRECTORIES.findIndex(function (x) { return x.id === id; });
      if (idx === -1) return false;
      DIRECTORIES.splice(idx, 1);
      return true;
    }
  };

  // =========================================================
  // Mock Player Controller (fake clock, exact PlayerState contract)
  // =========================================================
  var state = {
    // 默认空状态：曲库由 library.js 接管，真实曲目就绪后才会有 trackId / queue。
    // ?mock=1 压测时保留原型数据里那首「夜曲」和首批队列。
    trackId: USE_MOCK ? "t_0001" : null,
    status: USE_MOCK ? "paused" : "idle", // "idle" | "playing" | "paused"
    positionMs: USE_MOCK ? 14200 : 0,
    durationMs: USE_MOCK ? trackById["t_0001"].durationMs : 0,
    volume: 0.8,
    repeat: "all",    // "off" | "all" | "one"
    shuffle: false,
    queue: USE_MOCK
      ? FEATURED_TRACKS.slice(0, 12).filter(function (x) { return !x.missing; }).map(function (x) { return x.id; })
      : [],
    queueIndex: 0
  };

  var mutedVolumeBackup = 0.8;
  var listeners = { state: [], track: [], error: [] };
  var tickTimer = null;
  var lastTickAt = 0;

  /* ---------------- 播放状态持久化（重启恢复） ----------------
   * 只存「播放器状态」，不存曲库文件；在线曲目的可播地址每次重新解析。
   * 恢复永远是 paused，不自动出声。
   */
  var PLAYBACK_KEY = "xplayer.playback.v1";
  var saveTimer = null;
  var restoreDone = false;

  function savePlaybackNow() {
    try {
      if (!state.trackId) {
        global.localStorage.removeItem(PLAYBACK_KEY);
        return;
      }
      global.localStorage.setItem(PLAYBACK_KEY, JSON.stringify({
        trackId: state.trackId,
        positionMs: Math.round(state.positionMs || 0),
        durationMs: state.durationMs || 0,
        queue: state.queue.slice(0, 500),
        queueIndex: state.queueIndex,
        volume: state.volume,
        repeat: state.repeat,
        shuffle: state.shuffle,
        savedAt: Date.now()
      }));
    } catch (e) { /* 隐私模式 / 配额满：不影响播放 */ }
  }

  function scheduleSavePlayback() {
    if (saveTimer) return;
    saveTimer = global.setTimeout(function () {
      saveTimer = null;
      savePlaybackNow();
    }, 800);
  }

  function readSavedPlayback() {
    try {
      var raw = global.localStorage.getItem(PLAYBACK_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  /** 曲库就绪后恢复上一首与队列（paused）。返回是否恢复成功。 */
  function restorePlayback() {
    if (restoreDone) return false;
    var raw = readSavedPlayback();
    var tr = raw && raw.trackId ? repo.getTrack(raw.trackId) : null;
    if (!raw || !tr) {
      restoreDone = true;
      return false;
    }
    restoreDone = true;
    var queue = (raw.queue || []).filter(function (id) { return !!repo.getTrack(id); });
    var idx = queue.indexOf(raw.trackId);
    if (idx === -1) {
      queue.unshift(raw.trackId);
      idx = 0;
    }
    state.queue = queue;
    state.queueIndex = Math.max(0, Math.min(idx, queue.length - 1));
    state.trackId = raw.trackId;
    state.durationMs = tr.previewOnly
      ? Math.min(30000, tr.durationMs || 30000)
      : (tr.durationMs || Number(raw.durationMs) || 0);
    state.positionMs = Math.max(0, Math.min(Number(raw.positionMs) || 0, state.durationMs || 0));
    state.status = "paused";
    if (typeof raw.volume === "number") state.volume = Math.max(0, Math.min(1, raw.volume));
    if (raw.repeat === "off" || raw.repeat === "all" || raw.repeat === "one") state.repeat = raw.repeat;
    state.shuffle = !!raw.shuffle;
    notifyState(true);
    return true;
  }

  global.addEventListener("xplayer:library", function (ev) {
    var d = (ev && ev.detail) || {};
    if (d.pending) return;
    if (d.active || d.total > 0 || d.count > 0) restorePlayback();
    else restoreDone = true;
  });

  global.addEventListener("beforeunload", savePlaybackNow);
  global.addEventListener("pagehide", savePlaybackNow);

  // Optional BroadcastChannel for syncing with overlay.html when open in same origin
  var channel = null;
  try {
    if (global.__XSHELL__ && typeof global.__XSHELL__.call === "function") {
      // 壳内两个 WebView 没有共享 JS 上下文：用 ev.publish / __XSHELL_EV__ 代替 BroadcastChannel。
      channel = {
        onmessage: null,
        postMessage: function (msg) {
          try {
            // 把 promise 交给调用方：壳的 ev.publish 会回 {delivered, coalesced}，
            // 整包被 33ms 节流合并掉时要能重发（request-sync 的首帧就是这么丢的）
            return global
              .__XSHELL__.call("ev.publish", { topic: "xplayer.sync", data: msg, target: "others" })
              .catch(function () {});
          } catch (e) {
            return null;
          }
        }
      };
      global.__XSHELL_EV__ = function (topic, data) {
        if (topic !== "xplayer.sync" || !channel.onmessage) return;
        try { channel.onmessage({ data: data }); } catch (e) { /* 忽略 */ }
      };
    } else if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("xplayer-sync");
    }
  } catch (e) {
    channel = null;
  }

  /* ---------- 真实音频后端（曲目带 src 时启用；否则沿用假时钟） ---------- */
  var audioElCache = null;

  /* =========================================================
   * 响度归一化（「音量归一化」开关的真实实现）
   *
   * 为什么不接 AudioContext / GainNode：
   *   一旦 createMediaElementSource，元素音频就只能走图、再也回不到直出，
   *   attachSrc / resolveOnline / 出错重解析这些逻辑全要跟着改。归一化只需要
   *   一个标量增益，写 el.volume 就够，风险低一个数量级。
   *
   * 口径：
   *   - 响度：BS.1770-4 综合响度（K 加权 + 400ms 块 75% 重叠 + 绝对/相对双门限）
   *   - 目标：-14 LUFS
   *   - 天花板：峰值压到 -0.5 dBFS 以下（宁可达不到目标响度，也不削波）
   *   - 测不出（跨域 CORS、超大文件、解码失败）就退回 1.0，绝不阻碍播放
   *   - 缓存键用 normKey(track)（id + 相对路径 + 体积），**不存 URL**：私有源的 URL
   *     带凭据，不能落 localStorage；而 id 是扫描序号，单独用它会在重扫后串味
   * ========================================================= */
  var NORM_SETTING_KEY = "xplayer.audio.normalize";
  var NORM_CACHE_KEY = "xplayer.audio.normalize.cache";
  var NORM_TARGET = -14;
  var NORM_CEIL_DB = -0.5;
  var NORM_MAX_BYTES = 20 * 1024 * 1024;
  var NORM_MAX_SECONDS = 300;
  var NORM_CACHE_MAX = 400;

  var norm = { enabled: false, gain: 1, gainFor: null, cache: {}, tried: {} };
  var normDecodeCtx = null;

  (function loadNormSetting() {
    try {
      norm.enabled = global.localStorage.getItem(NORM_SETTING_KEY) === "1";
      var raw = global.localStorage.getItem(NORM_CACHE_KEY);
      if (raw) norm.cache = JSON.parse(raw) || {};
    } catch (e) { /* 隐私模式 / file://：只影响本次会话 */ }
  })();

  function saveNormSetting() {
    try { global.localStorage.setItem(NORM_SETTING_KEY, norm.enabled ? "1" : "0"); } catch (e) {}
  }

  function saveNormCache() {
    try {
      var ids = Object.keys(norm.cache);
      if (ids.length > NORM_CACHE_MAX) {
        ids.slice(0, ids.length - NORM_CACHE_MAX).forEach(function (id) { delete norm.cache[id]; });
      }
      global.localStorage.setItem(NORM_CACHE_KEY, JSON.stringify(norm.cache));
    } catch (e) {}
  }

  /** BS.1770-4 的两级 K 加权系数（按实际采样率推导，别写死 48k 的常数）。 */
  function kWeightCoefs(rate) {
    var f1 = 1681.974450955533;
    var G1 = 3.999843853973347;
    var Q1 = 0.7071752369554196;
    var K1 = Math.tan(Math.PI * f1 / rate);
    var Vh = Math.pow(10, G1 / 20);
    var Vb = Math.pow(Vh, 0.4996667741545416);
    var a0 = 1 + K1 / Q1 + K1 * K1;
    var shelf = {
      b0: (Vh + Vb * K1 / Q1 + K1 * K1) / a0,
      b1: 2 * (K1 * K1 - Vh) / a0,
      b2: (Vh - Vb * K1 / Q1 + K1 * K1) / a0,
      a1: 2 * (K1 * K1 - 1) / a0,
      a2: (1 - K1 / Q1 + K1 * K1) / a0
    };
    var f2 = 38.13547087602444;
    var Q2 = 0.5003270373238773;
    var K2 = Math.tan(Math.PI * f2 / rate);
    var den = 1 + K2 / Q2 + K2 * K2;
    var hp = {
      b0: 1 / den,
      b1: -2 / den,
      b2: 1 / den,
      a1: 2 * (K2 * K2 - 1) / den,
      a2: (1 - K2 / Q2 + K2 * K2) / den
    };
    return [shelf, hp];
  }

  function applyBiquad(d, c) {
    var x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (var i = 0; i < d.length; i++) {
      var x = d[i];
      var y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      x2 = x1; x1 = x;
      y2 = y1; y1 = y;
      d[i] = y;
    }
  }

  /** 会把 chans 就地改写成 K 加权信号，调用方不要再复用。 */
  function integratedLufs(chans, rate) {
    var k = kWeightCoefs(rate);
    for (var c = 0; c < chans.length; c++) {
      applyBiquad(chans[c], k[0]);
      applyBiquad(chans[c], k[1]);
    }
    var blockLen = Math.max(1, Math.round(0.4 * rate));
    var step = Math.max(1, Math.round(0.1 * rate));
    var n = chans[0].length;
    if (n < blockLen) return -Infinity;

    var zs = [];
    var ls = [];
    for (var st = 0; st + blockLen <= n; st += step) {
      var sum = 0;
      for (var ch = 0; ch < chans.length; ch++) {
        var d = chans[ch];
        var s = 0;
        for (var i = st; i < st + blockLen; i++) s += d[i] * d[i];
        sum += s / blockLen;
      }
      zs.push(sum);
      ls.push(-0.691 + 10 * Math.log10(sum > 0 ? sum : 1e-12));
    }

    var acc = 0, cnt = 0, j;
    for (j = 0; j < zs.length; j++) if (ls[j] > -70) { acc += zs[j]; cnt++; }
    if (!cnt) return -Infinity;
    var rel = -0.691 + 10 * Math.log10(acc / cnt) - 10;

    var acc2 = 0, cnt2 = 0;
    for (j = 0; j < zs.length; j++) {
      if (ls[j] > -70 && ls[j] > rel) { acc2 += zs[j]; cnt2++; }
    }
    if (!cnt2) return -Infinity;
    return -0.691 + 10 * Math.log10(acc2 / cnt2);
  }

  /** 返回 { lufs, peak }；超过 NORM_MAX_SECONDS 只测前段（避免主线程卡太久）。 */
  function analyzeLoudness(buf) {
    var rate = buf.sampleRate;
    var maxLen = Math.round(NORM_MAX_SECONDS * rate);
    var chans = [];
    var peak = 0;
    var c, i, d;
    for (c = 0; c < buf.numberOfChannels; c++) {
      d = buf.getChannelData(c);
      var len = Math.min(d.length, maxLen);
      for (i = 0; i < len; i++) {
        var v = d[i] < 0 ? -d[i] : d[i];
        if (v > peak) peak = v;
      }
      chans.push(d.subarray(0, len));
    }
    return { lufs: integratedLufs(chans, rate), peak: peak };
  }

  /** 只用来解码，不参与播放：OfflineAudioContext 不需要用户手势，也不碰硬件。 */
  function normDecode() {
    if (normDecodeCtx) return normDecodeCtx;
    var Off = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (!Off) return null;
    try { normDecodeCtx = new Off(2, 1, 48000); } catch (e) { normDecodeCtx = null; }
    return normDecodeCtx;
  }

  /**
   * 响度缓存的键：track.id 在本地库里是**扫描序号**（lib_t_<idx>），重扫一遍同 id
   * 会指向别的文件，只按 id 缓存会把 A 的增益套到 B 上。加上相对路径与体积才稳定。
   * 三者都不含凭据（在线曲目的 path 是 source:sourceId，不是直链）。
   */
  function normKey(tr) {
    if (!tr) return "";
    return [tr.id || "", tr.path || "", tr.size || 0].join("|");
  }

  function normGainFor(m) {
    if (!m || !isFinite(m.lufs)) return 1;
    var db = NORM_TARGET - m.lufs;
    if (isFinite(m.peak) && m.peak > 0) {
      var ceil = NORM_CEIL_DB - 20 * Math.log10(m.peak);
      if (db > ceil) db = ceil;
    }
    db = Math.max(-18, Math.min(12, db));
    return Math.pow(10, db / 20);
  }

  /** 当前曲目该乘多少增益；跨曲目时自动回到 1.0，避免把上一首的增益带过来。 */
  function normGainNow() {
    if (!norm.enabled) return 1;
    var tr = currentTrack();
    if (!tr || norm.gainFor !== normKey(tr)) return 1;
    return norm.gain;
  }

  function applyVolume(el) {
    if (!el) return;
    var v = state.volume * normGainNow();
    if (!(v >= 0)) v = 0;
    // el.volume 的上限就是 1：用户音量高时归一化会被这个上限吃掉一部分
    if (v > 1) v = 1;
    el.volume = v;
    el.muted = state.volume === 0;
  }

  /** 拿不到音频字节（跨域 / 私有源）时静默放弃，只记一次，别每次播放都重试。 */
  function measureLoudness(url, tr) {
    var id = normKey(tr);
    if (!id || norm.tried[id]) return Promise.resolve(null);
    if (norm.cache[id]) return Promise.resolve(norm.cache[id]);
    var ctx = normDecode();
    if (!ctx || typeof global.fetch !== "function" || !/^https?:|^blob:|^file:/i.test(url)) {
      norm.tried[id] = 1;
      return Promise.resolve(null);
    }
    return global.fetch(url).then(function (res) {
      if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "?"));
      var len = Number(res.headers.get("content-length") || 0);
      if (len > NORM_MAX_BYTES) throw new Error("体积 " + Math.round(len / 1048576) + " MB");
      return res.arrayBuffer();
    }).then(function (ab) {
      if (ab.byteLength > NORM_MAX_BYTES) throw new Error("体积超标");
      return ctx.decodeAudioData(ab);
    }).then(function (buf) {
      var m = analyzeLoudness(buf);
      if (!m || !isFinite(m.lufs)) throw new Error("响度不可用");
      norm.cache[id] = m;
      saveNormCache();
      return m;
    }).catch(function (err) {
      norm.tried[id] = 1;
      // 只报类别，绝不打印 URL（私有源地址带凭据）
      var why = (err && /^HTTP \d+$/.test(err.message)) ? err.message : "音频不可读";
      if (global.console && typeof global.console.debug === "function") {
        global.console.debug("[响度归一化] 跳过 " + id + "：" + why);
      }
      return null;
    });
  }

  /** 当前可读的音频地址：优先曲目上记的 src，其次元素当前的 src（壳模式）。 */
  function currentSrc() {
    var tr = currentTrack();
    if (tr && tr.src) return tr.src;
    var el = audioElCache;
    var s = el && el.getAttribute("src");
    return s || "";
  }

  function startNormalization(tr, url) {
    if (!norm.enabled || !tr || !url) return;
    var hit = norm.cache[normKey(tr)];
    if (hit) {
      norm.gain = normGainFor(hit);
      norm.gainFor = normKey(tr);
      applyVolume(audio());
      return;
    }
    measureLoudness(url, tr).then(function (m) {
      if (!m) return;
      if (state.trackId !== tr.id) return; // 测量期间已经切歌
      norm.gain = normGainFor(m);
      norm.gainFor = normKey(tr);
      applyVolume(audio());
      notifyState(false);
    }).catch(function () { /* 已在上游吞掉 */ });
  }

  function audio() {
    if (audioElCache) return audioElCache;
    var el = document.getElementById("audio-slot");
    if (!el) {
      el = document.createElement("audio");
      el.id = "audio-slot";
      el.preload = "none";
      el.hidden = true;
      document.body.appendChild(el);
    }
    el.addEventListener("timeupdate", function () {
      if (!trackHasSrc() || state.status !== "playing") return;
      state.positionMs = Math.round(el.currentTime * 1000);
      // 快放完了：提前把下一首的地址解出来（只解一次，见 schedulePreload 的 pending 去重）
      if (state.durationMs && state.durationMs - state.positionMs < 20000) schedulePreload();
      notifyState(false);
    });
    el.addEventListener("loadedmetadata", function () {
      if (!trackHasSrc()) return;
      // 重启恢复 / 切回曲目时，把保存的进度落回去（只落一次）
      if (el.dataset.pendingSeek) {
        var seekMs = Number(el.dataset.pendingSeek);
        delete el.dataset.pendingSeek;
        if (isFinite(el.duration) && seekMs > 0 && seekMs < el.duration * 1000 - 500) {
          try { el.currentTime = seekMs / 1000; } catch (e) { /* 忽略 */ }
        }
      }
      if (isFinite(el.duration) && el.duration > 0) {
        state.durationMs = Math.round(el.duration * 1000);
        var tr = currentTrack();
        if (tr) tr.durationMs = state.durationMs;
        notifyState(false);
      }
    });
    el.addEventListener("ended", function () {
      if (!trackHasSrc()) return;
      if (state.repeat === "one") {
        el.currentTime = 0;
        el.play().catch(function () {});
        state.positionMs = 0;
        notifyState(false);
      } else {
        player.next(true);
      }
    });
    el.addEventListener("error", function () {
      if (!trackHasSrc()) return;
      var tr = currentTrack();
      // 把 <audio> 的错误码翻成人话，便于定位（4 多半是混合内容/格式不支持，2 是网络）
      var MEDIA_ERR = { 1: "已中止", 2: "网络错误", 3: "解码失败", 4: "地址不可播（格式/混合内容/权限）" };
      var ec = el.error ? el.error.code : 0;
      var reason = ec ? "（" + (MEDIA_ERR[ec] || ("ERR " + ec)) + "）" : "";
      // 壳模式：media.open 的 URL 有 TTL（默认 12h），过期后换一个再试一次
      if (tr && tr.grant && tr.rel && el.dataset.retried !== "1") {
        el.dataset.retried = "1";
        resolveMedia(tr);
        return;
      }
      // 在线音源：CDN 直链有时效（且会换 CDN 节点），重新解析一次再试
      if (tr && tr.source && !tr.grant && el.dataset.onlineRetried !== "1" &&
          global.XPlayerSources && typeof global.XPlayerSources.resolve === "function") {
        el.dataset.onlineRetried = "1";
        state.status = "paused";
        notifyState(false);
        global.XPlayerSources.resolve(tr).then(function (r) {
          if (!r || !r.url) throw new Error("no url");
          tr.src = r.url;
          el.src = r.url;
          applyVolume(el);
          startNormalization(tr, r.url);
          state.status = "playing";
          notifyState(true);
          return el.play();
        }).catch(function () {
          emit("error", { code: "PLAYBACK_ERROR", message: "无法播放：" + (tr.title || "未知曲目") + reason });
          state.status = "paused";
          notifyState(false);
        });
        return;
      }
      emit("error", { code: "PLAYBACK_ERROR", message: "无法播放：" + (tr ? tr.title : "未知曲目") + reason });
      state.status = "paused";
      notifyState(false);
    });
    audioElCache = el;
    return el;
  }

  function currentTrack() {
    return state.trackId ? repo.getTrack(state.trackId) : null;
  }

  function trackHasSrc() {
    var tr = currentTrack();
    return !!(tr && (tr.src || (tr.grant && tr.rel)));
  }

  /* =========================================================
   * 预载下一首（设置里的「预载下一首」）
   *
   * 作用：提前解出下一首的可播地址，并预热一个 <audio>；切歌时不再等一次
   *      「在线解析 / media.open」往返，听感上更连贯。
   * 边界（故意不预载，预错了反而更慢也更费流量）：
   *     随机播放（下一首是随机的）、单曲循环、队列尾巴且不循环、暂停态、缺失文件。
   * 注意：这不是 gapless（样本级无缝），只是把"解析延迟"提前付掉。
   * ========================================================= */
  var PRELOAD_KEY = "xplayer.audio.preload";
  var preload = { enabled: true, trackId: null, url: "", el: null, pending: null };

  (function loadPreloadSetting() {
    try {
      var raw = global.localStorage.getItem(PRELOAD_KEY);
      if (raw !== null) preload.enabled = raw === "1";
    } catch (e) { /* 隐私模式：保持默认开 */ }
  })();

  function savePreloadSetting() {
    try { global.localStorage.setItem(PRELOAD_KEY, preload.enabled ? "1" : "0"); } catch (e) {}
  }

  function nextTrackForPreload() {
    var q = state.queue || [];
    if (q.length < 2) return null;
    if (state.shuffle || state.repeat === "one") return null;
    var i = state.queueIndex + 1;
    if (i >= q.length) {
      if (state.repeat !== "all") return null;
      i = 0;
    }
    if (i === state.queueIndex) return null;
    var tr = repo.getTrack(q[i]);
    if (!tr || tr.missing) return null;
    return tr;
  }

  function preloadAudioEl() {
    if (preload.el) return preload.el;
    var el = document.getElementById("audio-preload");
    if (!el) {
      el = document.createElement("audio");
      el.id = "audio-preload";
      el.preload = "auto";
      el.hidden = true;
      document.body.appendChild(el);
    }
    preload.el = el;
    return el;
  }

  function stopPreload() {
    preload.trackId = null;
    preload.url = "";
    preload.pending = null;
    var el = preload.el;
    if (!el) return;
    try { el.pause(); } catch (e) {}
    el.removeAttribute("src");
    try { el.load(); } catch (e) {}
  }

  /** 解下一首的地址：直链 → 壳媒体授权 → 缓存/入库文件 → 在线音源。 */
  function resolvePlannedUrl(tr) {
    if (tr.src) return Promise.resolve(tr.src);
    if (tr.grant && tr.rel) {
      var h = global.XPlayerHost;
      if (h && typeof h.openMedia === "function") {
        return h.openMedia(tr.grant, tr.rel).then(function (m) { return (m && m.url) || ""; });
      }
      return Promise.resolve("");
    }
    if (!tr.source) return Promise.resolve("");
    var cache = global.XPlayerCache;
    var cached = cache && typeof cache.tryOpen === "function"
      ? Promise.resolve(cache.tryOpen(tr)).catch(function () { return null; })
      : Promise.resolve(null);
    return cached.then(function (hit) {
      if (hit && hit.url) return hit.url;
      if (!global.XPlayerSources || typeof global.XPlayerSources.resolve !== "function") return "";
      return global.XPlayerSources.resolve(tr).then(function (r) { return (r && r.url) || ""; });
    });
  }

  function schedulePreload() {
    if (!preload.enabled || state.status !== "playing") return;
    var tr = nextTrackForPreload();
    if (!tr) {
      if (preload.trackId) stopPreload();
      return;
    }
    if (preload.trackId === tr.id || preload.pending === tr.id) return;
    var token = tr.id;
    preload.pending = token;
    resolvePlannedUrl(tr).then(function (url) {
      if (preload.pending !== token) return;
      preload.pending = null;
      if (!url || !preload.enabled) return;
      if (state.trackId === token) return;   // 已经开始放它了，别覆盖
      preload.trackId = token;
      preload.url = url;
      tr.src = url;                          // 切过去时 attachSrc 直接用，不再解析
      try {
        var el = preloadAudioEl();
        el.src = url;
        el.load();
      } catch (e) { /* 预热失败不影响播放 */ }
    }).catch(function () {
      if (preload.pending === token) preload.pending = null;
    });
  }

  /** 壳模式：track.grant + track.rel 异步换一个可直接喂给 <audio> 的 URL。 */
  function resolveMedia(tr) {
    var h = global.XPlayerHost;
    if (!h || typeof h.openMedia !== "function") {
      emit("error", { code: "EUNSUPPORTED", message: "当前宿主不支持 media.open" });
      state.status = "paused";
      notifyState(false);
      return;
    }
    var el = audio();
    el.dataset.trackId = tr.id;
    el.dataset.resolving = "1";
    el.removeAttribute("src");
    try { el.load(); } catch (e) {}
    h.openMedia(tr.grant, tr.rel)
      .then(function (media) {
        if (state.trackId !== tr.id) return;
        el.dataset.retried = "";
        el.dataset.resolving = "";
        el.src = media.url;
        applyVolume(el);
        startNormalization(tr, media.url);
        el.load();
        if (state.status === "playing") {
          el.play().catch(function () {});
        }
      })
      .catch(function (err) {
        el.dataset.resolving = "";
        if (state.trackId !== tr.id) return;
        emit("error", {
          code: (err && err.code) || "PLAYBACK_ERROR",
          message: "打开音频失败：" + ((err && err.message) || "")
        });
        state.status = "paused";
        notifyState(false);
      });
  }

  /** 在线曲目：只有 source/sourceId、没有直链时，先解析再播（入库的在线曲目走这里）。 */
  function resolveOnline(tr) {
    var el = audio();
    if (el.dataset.resolving === "1" && el.dataset.trackId === tr.id) return;
    el.pause();
    el.dataset.resolving = "1";
    el.dataset.trackId = tr.id;
    el.removeAttribute("src");
    try { el.load(); } catch (e) { /* 忽略 */ }

    function fail(code, message) {
      el.dataset.resolving = "";
      if (state.trackId !== tr.id) return;
      emit("error", { code: code, message: message });
      state.status = "paused";
      notifyState(false);
    }

    function finish(url, hit) {
      if (!url || state.trackId !== tr.id) return;
      tr.src = url;
      if (hit) {
        tr.cached = true;
        if (hit.pinned) tr.offline = true;
      }
      el.dataset.resolving = "";
      el.src = url;
      applyVolume(el);
      startNormalization(tr, url);
      if (state.positionMs > 0) el.dataset.pendingSeek = String(state.positionMs);
      el.load();
      if (state.status === "playing") el.play().catch(function () { /* 自动播放被拒，保持 paused */ });
    }

    // 入库下载（library/media）或试听缓存优先：本地有文件就不再联网
    var cache = global.XPlayerCache;
    var cachedTry = (cache && typeof cache.tryOpen === "function")
      ? Promise.resolve(cache.tryOpen(tr)).catch(function () { return null; })
      : Promise.resolve(null);

    cachedTry.then(function (hit) {
      if (hit && hit.url) {
        finish(hit.url, hit);
        return;
      }
      if (!global.XPlayerSources || typeof global.XPlayerSources.resolve !== "function") {
        fail("EUNSUPPORTED", "当前环境没有在线音源运行时");
        return;
      }
      var sourceList = typeof global.XPlayerSources.list === "function" ? global.XPlayerSources.list() : [];
      var sourceEnabled = !tr.source || sourceList.some(function (s) { return s.id === tr.source; });
      if (!sourceEnabled) {
        fail("EUNSUPPORTED",
          "当前环境没有启用音源「" + (tr.sourceName || tr.source) + "」；到「音源」页启用，或使用 XShell 版");
        return;
      }
      return global.XPlayerSources.resolve(tr).then(function (r) {
        if (!r || !r.url) throw new Error("没有可用音源");
        finish(r.url, null);
      }).catch(function (err) {
        fail((err && err.code) || "PLAYBACK_ERROR",
          "解析失败：" + ((err && err.message) || (tr && tr.title) || "未知曲目"));
      });
    }).catch(function (err) {
      fail("PLAYBACK_ERROR", "解析失败：" + ((err && err.message) || "未知错误"));
    });
  }

  function attachSrc(tr) {
    var el = audio();
    el.pause();
    if (!tr) {
      el.removeAttribute("src");
      el.dataset.trackId = "";
      try { el.load(); } catch (e) {}
      return;
    }
    if (tr.src) {
      el.dataset.trackId = tr.id;
      el.dataset.retried = "";
      el.dataset.onlineRetried = "";
      if (state.positionMs > 0) el.dataset.pendingSeek = String(state.positionMs);
      el.src = tr.src;
      applyVolume(el);
      startNormalization(tr, tr.src);
      el.load();
      return;
    }
    if (tr.grant && tr.rel) {
      resolveMedia(tr);
      return;
    }
    if (tr.source) {
      resolveOnline(tr);
      return;
    }
    el.removeAttribute("src");
    el.dataset.trackId = "";
    try { el.load(); } catch (e) {}
  }

  function playAudioIfNeeded() {
    var tr = currentTrack();
    if (!trackHasSrc()) {
      var probe = audio();
      // 在线曲目 / 壳授权媒体：没有现成 src 时先异步解析，解析完自己 play
      if (tr && (tr.source || (tr.grant && tr.rel))) {
        if (probe.dataset.resolving === "1" && probe.dataset.trackId === state.trackId) return;
        attachSrc(tr);
      }
      return;
    }
    var el = audio();
    if (el.dataset.trackId !== state.trackId) {
      attachSrc(tr);
      return;
    }
    if (!el.getAttribute("src")) {
      // 壳模式：media.open 还在进行中（resolveMedia 拿到 URL 后会自己 play）
      if (el.dataset.resolving === "1") return;
      attachSrc(tr);
      return;
    }
    applyVolume(el);
    el.play().catch(function () {
      /* 自动播放被浏览器拒绝：保持 paused 语义，用户点播放即可 */
    });
  }

  /* 歌词数据源：默认只有曲库里的歌词（repo.getLyric）。
   * 在线歌词（XPlayerLyric / 音源 lyric 能力）只有 UI 层知道，所以由 UI 注册 provider，
   * 浮层 payload 一律走这里 —— 否则桌面歌词窗永远拿不到在线歌词。 */
  var lyricProvider = null;

  function currentLyric(trackId) {
    if (!trackId) return null;
    if (lyricProvider) {
      try {
        var provided = lyricProvider(trackId);
        if (provided) return provided;
      } catch (e) {
        /* provider 抛错就退回曲库歌词，绝不影响播放 */
      }
    }
    return repo.getLyric(trackId);
  }

  /* 桌面歌词窗只需要「状态 + 当前句」，不需要整份播放器状态。
   * 以前每次 tick 都把 state（含 queue）+ 整份 track + 整份歌词塞进 ev.publish：
   * 大队列 + 逐字歌词轻松超过壳的 64KB 上限，壳回 ETOOLARGE，浮层从此停在
   * 「纯音乐，请欣赏」（2026-12-06 在 XShell 审计日志里抓到的就是这个）。
   * 现在的口径：
   *   - 每 tick：{ type, state:{status,positionMs,durationMs}, trackId }（~100B）
   *   - 换歌 / 歌词迟到 / request-sync：再带上瘦身后的 track + lyric
   */
  var lastRemoteTrackId;      // undefined = 还没发过整包
  var lastRemoteLyricKey = "";
  var fullRetry = 0;          // 整包被节流合并后的补发次数

  function lyricKeyOf(lyric) {
    if (!lyric) return "null";
    var lines = lyric.lines || [];
    return lines.length + "|" + (lyric.synced ? 1 : 0) + "|" + (lyric.hasWordLevel ? 1 : 0);
  }

  /** JSON 序列化后的 UTF-8 字节数：壳按字节判 64KB，中文一个字 3 字节，不能按字符数算。 */
  function utf8Bytes(value) {
    var s = JSON.stringify(value) || "";
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s).length;
    return unescape(encodeURIComponent(s)).length;
  }

  /** 整包里的歌词压到 ~56KB（UTF-8）以内：先丢逐字时间轴，还超就按行截断。 */
  function fitLyric(lyric) {
    if (!lyric) return null;
    var LIMIT = 56000;
    try {
      if (utf8Bytes(lyric) > LIMIT) {
        lyric = {
          offsetMs: lyric.offsetMs || 0,
          synced: !!lyric.synced,
          hasWordLevel: false,
          lines: (lyric.lines || []).map(function (l) {
            return { t: l.t, text: l.text, tr: l.tr || null };
          })
        };
      }
      var lines = lyric.lines || [];
      var keep = lines.length;
      while (keep > 1 && utf8Bytes({ lines: lines.slice(0, keep) }) > LIMIT - 2000) {
        keep = Math.floor(keep / 2);
      }
      if (keep < lines.length) {
        lyric = { offsetMs: lyric.offsetMs, synced: lyric.synced, hasWordLevel: false, lines: lines.slice(0, keep) };
      }
      return lyric;
    } catch (e) {
      return null; // 循环引用之类：宁可没有歌词，也别让整包发不出去
    }
  }

  function broadcastState(force) {
    if (!channel) return;
    // 哨兵只管壳内：ev.publish 有 30 次/秒配额，没浮层时别空转。
    // 浏览器里的 BroadcastChannel 没有配额，不设哨兵（否则开两个标签页调试时浮层永远是死的）。
    var shellChannel = !!(global.__XSHELL__ && typeof global.__XSHELL__.call === "function");
    if (shellChannel && !global.__xplayerRemoteWindows) return;
    try {
      var track = state.trackId ? repo.getTrack(state.trackId) : null;
      var lyric = currentLyric(state.trackId);
      var lyricKey = lyricKeyOf(lyric);
      var full = !!force || state.trackId !== lastRemoteTrackId || lyricKey !== lastRemoteLyricKey;
      var msg = {
        type: "player-state",
        state: {
          status: state.status,
          positionMs: state.positionMs,
          durationMs: state.durationMs
        },
        trackId: state.trackId || null
      };
      if (full) {
        // 只给浮层要用的字段：path/cover/queue 这些它不读，别塞进 64KB 配额里
        msg.track = track
          ? {
            id: track.id,
            title: track.title,
            artist: track.artist,
            album: track.album,
            durationMs: track.durationMs
          }
          : null;
        msg.lyric = fitLyric(lyric);
        lastRemoteTrackId = state.trackId;
        lastRemoteLyricKey = lyricKey;
      }
      var sent = channel.postMessage(msg);
      // 整包（换歌 / 首帧）被 ev.publish 的 33ms 节流合并掉时补发：轻量 tick 丢了无所谓，
      // 整包丢了浮层就停在旧内容，所以只给整包重试（最多 3 次）
      if (full && sent && typeof sent.then === "function") {
        sent.then(function (r) {
          if (r && r.delivered === 0 && r.coalesced && fullRetry < 3) {
            fullRetry += 1;
            setTimeout(function () { broadcastState(true); }, 60);
          } else {
            fullRetry = 0;
          }
        }).catch(function () {});
      }
    } catch (e) {
      // Ignore BroadcastChannel restriction on file://
    }
  }

  // 浮层（桌面歌词）点「重新同步」时要能立刻推一帧，而不是等下一次 tick
  global.__xplayerPushState = broadcastState;

  function emit(type, payload) {
    var list = listeners[type];
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](payload);
      } catch (e) {
        // Keep listener dispatch resilient
      }
    }
  }

  function notifyState(trackChanged) {
    var snapshot = Object.assign({}, state);
    emit("state", snapshot);
    if (trackChanged) {
      emit("track", snapshot);
    }
    broadcastState();
    scheduleSavePlayback();
  }

  function startClock() {
    if (tickTimer) return;
    lastTickAt = performance.now();
    tickTimer = setInterval(function () {
      if (state.status !== "playing" || !state.trackId) return;
      if (trackHasSrc()) {
        var el = audio();
        if (!el.paused) {
          state.positionMs = Math.round(el.currentTime * 1000);
          if (isFinite(el.duration) && el.duration > 0) {
            state.durationMs = Math.round(el.duration * 1000);
          }
          notifyState(false);
        }
        return;
      }
      // 在线曲目解析中：别用假时钟推进进度（解析完拿到 src 后 <audio> 会接管）
      var pendingTrack = currentTrack();
      if (pendingTrack && pendingTrack.source && !pendingTrack.src) return;
      var now = performance.now();
      var delta = Math.min(250, Math.max(0, now - lastTickAt));
      lastTickAt = now;
      state.positionMs += delta;
      if (state.positionMs >= state.durationMs) {
        if (state.repeat === "one") {
          state.positionMs = 0;
          notifyState(false);
        } else {
          player.next(true);
        }
      } else {
        notifyState(false);
      }
    }, 50);
  }

  function stopClock() {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  var player = {
    getState: function () {
      return Object.assign({}, state);
    },
    on: function (event, cb) {
      if (listeners[event]) listeners[event].push(cb);
    },
    off: function (event, cb) {
      if (!listeners[event]) return;
      var idx = listeners[event].indexOf(cb);
      if (idx !== -1) listeners[event].splice(idx, 1);
    },
    /**
     * 只「选中」一首歌，不预取字节、不进入播放：迷你窗启动时用来把第一首摆到台面上。
     * 这里不调 attachSrc，所以 <audio> 没有 src，用户按播放才真正发第一个字节请求
     * （示例曲库第一首 2.7 MB，启动就拉一遍是纯浪费）。
     */
    selectTrack: function (trackId, newQueue) {
      var tr = repo.getTrack(trackId);
      if (!tr || tr.missing) return false;
      if (Array.isArray(newQueue) && newQueue.length > 0) {
        state.queue = newQueue.slice();
        var idx = state.queue.indexOf(trackId);
        state.queueIndex = idx >= 0 ? idx : 0;
      } else if (state.queue.indexOf(trackId) === -1) {
        state.queue.unshift(trackId);
        state.queueIndex = 0;
      }
      state.trackId = trackId;
      state.durationMs = tr.durationMs;
      state.positionMs = 0;
      state.status = "paused";
      notifyState(true);
      return true;
    },
    playTrack: function (trackId, newQueue) {
      var tr = repo.getTrack(trackId);
      if (!tr) return false;
      if (tr.missing) {
        emit("error", { code: "FILE_MISSING", message: "文件找不到了：" + tr.title, track: tr });
        return false;
      }
      if (Array.isArray(newQueue) && newQueue.length > 0) {
        state.queue = newQueue.slice();
        var idx = state.queue.indexOf(trackId);
        state.queueIndex = idx >= 0 ? idx : 0;
      } else {
        var existingIdx = state.queue.indexOf(trackId);
        if (existingIdx >= 0) {
          state.queueIndex = existingIdx;
        } else {
          state.queue.unshift(trackId);
          state.queueIndex = 0;
        }
      }
      state.trackId = trackId;
      state.durationMs = tr.durationMs;
      state.positionMs = 0;
      state.status = "playing";
      attachSrc(tr);
      playAudioIfNeeded();
      startClock();
      stopPreload();
      schedulePreload();
      notifyState(true);
      return true;
    },
    play: function () {
      if (!state.trackId) {
        if (state.queue.length > 0) {
          return player.playTrack(state.queue[0]);
        }
        return false;
      }
      state.status = "playing";
      playAudioIfNeeded();
      startClock();
      notifyState(false);
      return true;
    },
    pause: function () {
      if (state.status !== "playing") return;
      state.status = "paused";
      if (trackHasSrc()) audio().pause();
      stopClock();
      notifyState(false);
    },
    togglePlay: function () {
      if (state.status === "playing") {
        player.pause();
      } else {
        player.play();
      }
    },
    seek: function (ms) {
      if (!state.trackId) return;
      state.positionMs = Math.max(0, Math.min(state.durationMs || 0, Math.round(ms)));
      if (trackHasSrc()) {
        audio().currentTime = state.positionMs / 1000;
      }
      notifyState(false);
    },
    seekRelative: function (deltaMs) {
      if (!state.trackId) return;
      player.seek(state.positionMs + deltaMs);
    },
    next: function (autoAdvance) {
      if (!state.queue.length) return;
      var nextIdx;
      if (state.shuffle && state.queue.length > 1) {
        nextIdx = Math.floor(Math.random() * state.queue.length);
        if (nextIdx === state.queueIndex) nextIdx = (nextIdx + 1) % state.queue.length;
      } else if (state.queueIndex + 1 < state.queue.length) {
        nextIdx = state.queueIndex + 1;
      } else if (state.repeat === "all" || !autoAdvance) {
        nextIdx = 0;
      } else {
        state.status = "paused";
        state.positionMs = state.durationMs;
        stopClock();
        notifyState(false);
        return;
      }
      // Skip missing tracks gracefully
      for (var tries = 0; tries < state.queue.length; tries++) {
        var candidate = repo.getTrack(state.queue[nextIdx]);
        if (candidate && !candidate.missing) {
          state.queueIndex = nextIdx;
          state.trackId = candidate.id;
          state.durationMs = candidate.durationMs;
          state.positionMs = 0;
          state.status = "playing";
          attachSrc(candidate);
          playAudioIfNeeded();
          startClock();
          stopPreload();
          schedulePreload();
          notifyState(true);
          return;
        }
        nextIdx = (nextIdx + 1) % state.queue.length;
      }
    },
    prev: function () {
      if (!state.queue.length) return;
      if (state.positionMs > 4000) {
        player.seek(0);
        return;
      }
      var prevIdx = (state.queueIndex - 1 + state.queue.length) % state.queue.length;
      var candidate = repo.getTrack(state.queue[prevIdx]);
      if (candidate && !candidate.missing) {
        state.queueIndex = prevIdx;
        state.trackId = candidate.id;
        state.durationMs = candidate.durationMs;
        state.positionMs = 0;
        state.status = "playing";
        attachSrc(candidate);
        playAudioIfNeeded();
        startClock();
        stopPreload();
        schedulePreload();
        notifyState(true);
      }
    },
    setVolume: function (vol) {
      var clamped = Math.max(0, Math.min(1, Math.round(vol * 100) / 100));
      state.volume = clamped;
      if (clamped > 0) mutedVolumeBackup = clamped;
      if (trackHasSrc()) applyVolume(audio());
      notifyState(false);
    },
    /** 音量归一化开关（真实实现；测不出响度的曲目按 1.0 直通）。 */
    setNormalize: function (on) {
      var next = !!on;
      if (next === norm.enabled) {
        // 仍要同步一次：可能换了曲目
        if (next) startNormalization(currentTrack(), currentSrc());
        return;
      }
      norm.enabled = next;
      saveNormSetting();
      norm.gain = 1;
      norm.gainFor = null;
      if (next) startNormalization(currentTrack(), currentSrc());
      else if (trackHasSrc()) applyVolume(audio());
      notifyState(false);
    },
    getNormalize: function () { return norm.enabled; },
    /** 「预载下一首」开关 + 诊断信息（自检页 / harness 用） */
    getPreload: function () { return preload.enabled; },
    setPreload: function (on) {
      preload.enabled = !!on;
      savePreloadSetting();
      if (preload.enabled) schedulePreload();
      else stopPreload();
      notifyState(false);
    },
    getPreloadInfo: function () {
      return {
        enabled: preload.enabled,
        trackId: preload.trackId,
        url: preload.url || "",
        elementSrc: (preload.el && preload.el.getAttribute("src")) || ""
      };
    },
    /** 歌词数据源注入（UI 层注册，含在线歌词）；传 null 退回曲库歌词。 */
    setLyricProvider: function (fn) {
      lyricProvider = typeof fn === "function" ? fn : null;
      return true;
    },
    /** 自检用：当前曲目施加了多少倍增益、它的响度缓存命中情况。 */
    getNormalizeInfo: function () {
      var tr = currentTrack();
      var m = tr ? norm.cache[normKey(tr)] : null;
      return {
        enabled: norm.enabled,
        gain: normGainNow(),
        lufs: m ? m.lufs : null,
        peak: m ? m.peak : null,
        measured: !!m
      };
    },
    toggleMute: function () {
      if (state.volume > 0) {
        mutedVolumeBackup = state.volume;
        state.volume = 0;
      } else {
        state.volume = mutedVolumeBackup > 0 ? mutedVolumeBackup : 0.6;
      }
      if (trackHasSrc()) applyVolume(audio());
      notifyState(false);
    },
    cycleRepeat: function () {
      var order = ["off", "all", "one"];
      state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length];
      notifyState(false);
    },
    toggleShuffle: function () {
      state.shuffle = !state.shuffle;
      notifyState(false);
    },
    playNextInQueue: function (trackId) {
      var tr = repo.getTrack(trackId);
      if (!tr || tr.missing) return false;
      var insertAt = Math.min(state.queueIndex + 1, state.queue.length);
      state.queue.splice(insertAt, 0, trackId);
      notifyState(false);
      return true;
    },
    appendQueue: function (trackIds) {
      var valid = trackIds.filter(function (id) {
        var tr = repo.getTrack(id);
        return tr && !tr.missing;
      });
      state.queue = state.queue.concat(valid);
      notifyState(false);
      return valid.length;
    },
    /** 队列内移动（拖拽/上移下移）。索引以当前队列为准。 */
    moveQueueItem: function (from, to) {
      if (from < 0 || from >= state.queue.length) return false;
      if (to < 0 || to >= state.queue.length || from === to) return false;
      var id = state.queue.splice(from, 1)[0];
      state.queue.splice(to, 0, id);
      var cur = state.queue.indexOf(state.trackId);
      if (cur >= 0) state.queueIndex = cur;
      notifyState(false);
      return true;
    },
    /** 从队列移除一条；移除正在播的会自动切到相邻一首。 */
    removeQueueItem: function (index) {
      if (index < 0 || index >= state.queue.length) return false;
      var wasCurrent = index === state.queueIndex;
      state.queue.splice(index, 1);
      if (index < state.queueIndex) state.queueIndex -= 1;
      if (wasCurrent) {
        if (!state.queue.length) {
          player.clearPlayback();
          return true;
        }
        state.queueIndex = Math.max(0, Math.min(index, state.queue.length - 1));
        player.playTrack(state.queue[state.queueIndex]);
        return true;
      }
      if (state.queueIndex >= state.queue.length) state.queueIndex = Math.max(0, state.queue.length - 1);
      notifyState(false);
      return true;
    },
    clearQueue: function () {
      if (state.trackId) {
        state.queue = [state.trackId];
        state.queueIndex = 0;
      } else {
        state.queue = [];
        state.queueIndex = 0;
      }
      notifyState(false);
      return true;
    },
    clearPlayback: function () {
      stopClock();
      attachSrc(null);
      state.trackId = null;
      state.status = "idle";
      state.positionMs = 0;
      state.durationMs = 0;
      state.queue = [];
      state.queueIndex = 0;
      restoreDone = true;
      notifyState(true);
      savePlaybackNow();
    }
  };

  if (channel) {
    channel.onmessage = function (ev) {
      var msg = ev.data || {};
      if (msg.type === "overlay-cmd") {
        if (msg.cmd === "toggle") player.togglePlay();
        else if (msg.cmd === "next") player.next(false);
        else if (msg.cmd === "prev") player.prev();
        else if (msg.cmd === "request-sync") {
          // 浮层主动要一帧 = 它确实开着；把「没有浮层」的旧标记纠正回来，
          // 否则主窗重载后它会被 broadcastState 的哨兵一直挡住
          global.__xplayerRemoteWindows = 1;
          broadcastState(true);
        }
        else if (msg.cmd === "close") {
          try {
            global.dispatchEvent(new CustomEvent("xplayer:close-overlay"));
          } catch (e) { /* 忽略 */ }
        }
      }
    };
  }

  global.XPlayerRepo = repo;
  global.XPlayerPlayer = player;
})(window);
