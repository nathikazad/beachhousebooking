const { isCrmPage } = require("./crm-path");
if (!isCrmPage(window.location.pathname)) {
  require("next-pwa/register");
}
