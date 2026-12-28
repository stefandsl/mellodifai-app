const { EventEmitter } = require("node:events");
const emit = EventEmitter.prototype.emit;
EventEmitter.prototype.emit = function (event, ...args) {
  if (event === "error" && args[0]?.message === "aborted") {
    const route = String(this.url || "")
      .split("?")[0]
      .split("/")[1];
    console.error(
      "T79 stream",
      this.constructor.name,
      this.listenerCount("error"),
      this.method,
      ["library", "create", "projects", "media", "_next", "api"].includes(route)
        ? route
        : "other",
      Boolean(this.headers?.["next-action"]),
      new Error().stack.split("\n").slice(2, 8).join("\n"),
    );
  }
  return emit.call(this, event, ...args);
};
