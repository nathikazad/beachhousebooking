import { isCrmPage } from "../../crm-path";
// pages/_document.js
import Document, { Html, Head, Main, NextScript } from 'next/document';

class MyDocument extends Document {
  render() {
    const path = this.props.__NEXT_DATA__.page;
    const crm = isCrmPage(path);
    const icon = crm ? "/crm/app-icon-192.png" : "/icon-192x192.png";
    // iPhones use a 180px square and round its corners themselves.
    const homeScreenIcon = crm ? "/crm/app-icon-180.png" : icon;
    return (
      <Html>
        <Head>
          <link rel="manifest" href={crm ? "/crm/manifest.json" : "/manifest.json"} />
          <meta name="theme-color" content={crm ? "#ffffff" : "#000000"} />
          <link rel="icon" href={icon} />
          <link rel="apple-touch-icon" sizes={crm ? "180x180" : undefined} href={homeScreenIcon} />
        </Head>
        <body>
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}

export default MyDocument;
