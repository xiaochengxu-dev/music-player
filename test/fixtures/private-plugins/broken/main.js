/* 坏插件夹具：api 版本不兼容 + 非法 host，应该被加载器整条跳过 */
XPlayerPlugins.define({ id: "broken", create: function () { return {}; } });
