/* 测试夹具：最小可用插件（加载器集成测试用，不参与生产） */
XPlayerPlugins.define({
  id: "hello",
  create: function (ctx) {
    return {
      async search(q) {
        return [{
          sourceId: "hello-1",
          title: ((ctx.config && ctx.config.greeting) || "你好") + " · " + q,
          artist: "Fixture",
          album: "Harness",
          durationMs: 1000
        }];
      },
      async resolve() {
        return { url: new URL("demo/01-gymnopedie-1.mp3", location.href).href, mime: "audio/mpeg" };
      }
    };
  },
  test: function (cfg) { return { ok: true, message: "hello ok / " + ((cfg && cfg.greeting) || "") }; }
});
