/* 未授权夹具：验证 unofficial 标记、红色警告与"用户确认后才执行"的链路 */
XPlayerPlugins.define({
  id: "unofficial",
  create: function (ctx) {
    ctx.log("unofficial 夹具已执行（说明用户已确认）");
    return {
      async search(q) {
        return [{ sourceId: "u1", title: "未授权曲目 · " + q, artist: "Fixture", album: "Harness", durationMs: 2000 }];
      },
      async resolve() {
        return { url: new URL("demo/02-gymnopedie-2.mp3", location.href).href, mime: "audio/mpeg" };
      }
    };
  }
});
