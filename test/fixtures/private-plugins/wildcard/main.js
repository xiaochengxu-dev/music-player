/* 通配符夹具：验证「运行时授权不接受 *」时，加载器会跳过通配符而不是整个插件失败 */
XPlayerPlugins.define({
  id: "wildcard",
  create: function () {
    return {
      async search() {
        return [{ sourceId: "w1", title: "通配符夹具曲目", artist: "Fixture", album: "Harness", durationMs: 3000 }];
      },
      async resolve() {
        return { url: new URL("demo/03-gymnopedie-3.mp3", location.href).href, mime: "audio/mpeg" };
      }
    };
  }
});
