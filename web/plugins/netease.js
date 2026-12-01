/* 音源插件：网易云（plugins/netease.js）
 *
 * 只做四件事：搜索 / 解析直链 / 歌词 / 封面。
 * 所有出网都经 ctx.raw()：
 *   - 壳里 → net.fetch（无 CORS，按 manifest 的 x_shell.net.hosts 放行）
 *   - 浏览器 → fetch（平台没开 CORS，属预期降级，会明确报 EUNSUPPORTED/网络错误）
 *
 * 解析策略（两级，见 resolve）：
 *   ① 请壳只取 302 的 Location（follow:false），再自己把 http 改成 https —— 确定性最好；
 *   ② 兜底：直接把 outer url 交给 <audio>，由浏览器跟随 302。
 */
(function (global) {
  "use strict";

  var S = global.XPlayerSources;
  if (!S) {
    if (global.console) global.console.warn("[netease] 缺少 XPlayerSources，插件未加载");
    return;
  }

  var REFERER = "https://music.163.com/";

  function outerUrl(id) {
    return "https://music.163.com/song/media/outer/url?id=" + encodeURIComponent(id) + ".mp3";
  }

  S.define({
    id: "netease",
    name: "网易云",
    icon: "icon.svg",
    capabilities: ["search", "resolve", "lyric", "cover"],
    // 这份是"公开可写进清单"的主机；私有实例应走 net.hosts.request 运行时批准
    hosts: ["music.163.com", "*.music.126.net"],
    create: function (ctx) {
      return {
        search: function (q, opts) {
          var limit = (opts && opts.limit) || 30;
          var url = "https://music.163.com/api/search/get/web?s=" + encodeURIComponent(q) +
            "&type=1&offset=0&limit=" + limit;
          return ctx.json(url, { headers: { Referer: REFERER } }).then(function (d) {
            var songs = (d && d.result && d.result.songs) || [];
            return songs.map(function (s) {
              var artists = (s.artists || []).map(function (a) { return a.name; }).filter(Boolean);
              return {
                sourceId: String(s.id),
                title: s.name || "",
                artist: artists.join(" / "),
                album: (s.album && s.album.name) || "",
                durationMs: s.duration || 0,
                coverUrl: (s.album && s.album.picUrl) || ""
              };
            });
          });
        },

        resolve: function (track) {
          var id = track && track.sourceId;
          if (!id) return Promise.reject(new Error("缺少 sourceId"));

          // ① 只取 302 的 Location，然后升级成 https（壳支持 follow:false 时最稳）
          return ctx.raw(outerUrl(id), {
            follow: false,
            headers: { Referer: REFERER }
          }).then(function (r) {
            var loc = r.headers && (r.headers.location || r.headers.Location);
            if (r.status >= 300 && r.status < 400 && loc) {
              return {
                url: String(loc).replace(/^http:/, "https:"),
                mime: "audio/mpeg",
                strategy: "location"
              };
            }
            // 壳不支持 follow:false（已跟随）或没给 Location → 兜底
            return { url: outerUrl(id), mime: "audio/mpeg", needsRedirect: true, strategy: "redirect" };
          }).catch(function () {
            // 壳不认识 follow:false / http 目标被策略拦 / 网络错误 → 兜底
            return { url: outerUrl(id), mime: "audio/mpeg", needsRedirect: true, strategy: "redirect" };
          });
        },

        lyric: function (track) {
          var id = track && track.sourceId;
          if (!id) return Promise.resolve(null);
          var url = "https://music.163.com/api/song/lyric?id=" + encodeURIComponent(id) + "&lv=1&kv=1&tv=-1";
          return ctx.json(url, { headers: { Referer: REFERER } }).then(function (d) {
            var lrc = (d && d.lrc && d.lrc.lyric) || "";
            var tr = (d && d.tlyric && d.tlyric.lyric) || "";
            return lrc ? { lrc: lrc, translation: tr || "" } : null;
          });
        },

        cover: function (track) { return (track && track.coverUrl) || ""; }
      };
    }
  });
})(window);
