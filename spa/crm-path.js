// Used before React mounts, in the Next document and in the app dispatcher.
exports.isCrmPage = path => path === "/crm" || path.startsWith("/crm/");
