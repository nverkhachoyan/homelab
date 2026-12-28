const http = require("node:http");
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const hubRoot = path.resolve(__dirname, "..");
const clientOrigin = path.join(__dirname, "package.json");
const sharedRoots = ["plugins", "server"].map((dir) => path.join(hubRoot, dir));

const config = getDefaultConfig(__dirname);

config.watchFolders = [...config.watchFolders, ...sharedRoots];

const isInside = (dir, file) => file.startsWith(dir + path.sep);
const isInstalled = (file) => file.includes(`${path.sep}node_modules${path.sep}`);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const origin = context.originModulePath;
  if (isInstalled(origin)) return context.resolveRequest(context, moduleName, platform);

  if (/^\.{1,2}\//.test(moduleName)) {
    // Server sources use NodeNext specifiers, where "./types.js" means types.ts.
    const source = moduleName.replace(/\.js$/, "");
    if (source !== moduleName) {
      try {
        return context.resolveRequest(context, source, platform);
      } catch {
        return context.resolveRequest(context, moduleName, platform);
      }
    }
    return context.resolveRequest(context, moduleName, platform);
  }

  // Plugins sit beside the hub's own React, so their packages have to come from the client.
  if (sharedRoots.some((dir) => isInside(dir, origin))) {
    return context.resolveRequest(
      { ...context, originModulePath: clientOrigin },
      moduleName,
      platform,
    );
  }
  return context.resolveRequest(context, moduleName, platform);
};

// The web app calls the hub on its own origin, so `pnpm web` passes those calls on.
const hubUrl = new URL(process.env.HUB_URL ?? "http://127.0.0.1:8080");

config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  if (!/^\/(?:api|speak|announce)(?:[/?]|$)/.test(req.url)) return middleware(req, res, next);
  const upstream = http.request(
    new URL(req.url, hubUrl),
    { method: req.method, headers: req.headers },
    (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: `Could not reach the hub at ${hubUrl.origin}` }));
  });
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
};

module.exports = config;
