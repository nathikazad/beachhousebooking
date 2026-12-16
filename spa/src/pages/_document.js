import { isCrmPage } from "../../crm-path";
// pages/_document.js
import Document, { Html, Head, Main, NextScript } from 'next/document';

class MyDocument extends Document {
  render() {
    const path = this.props.__NEXT_DATA__.page;
    const crm = isCrmPage(path);
    const icon = crm ? "/crm/icon-192.png" : "/icon-192x192.png";
    return (
      <Html>
        <Head>
          <link rel="manifest" href={crm ? "/crm/manifest.json" : "/manifest.json"} />
          <meta name="theme-color" content={crm ? "#ffffff" : "#000000"} />
          <link rel="icon" href={icon} />
          <link rel="apple-touch-icon" href={icon} />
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
