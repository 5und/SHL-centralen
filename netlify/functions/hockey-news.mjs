
const FEEDS = [
  "https://news.google.com/rss/search?q=SHL+hockey&hl=sv&gl=SE&ceid=SE:sv",
  "https://news.google.com/rss/search?q=ishockey+NHL+IIHF&hl=sv&gl=SE&ceid=SE:sv"
];

function decode(value = "") {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .trim();
}

function tag(xml, name) {
  const match = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "i"));
  return match ? decode(match[1]) : "";
}

export const handler = async () => {
  try {
    const responses = await Promise.all(
      FEEDS.map(url => fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 SHL-centralen/1.0" }
      }))
    );

    const xmlFeeds = await Promise.all(responses.map(async response => {
      if (!response.ok) throw new Error(`Nyhetsflöde svarade ${response.status}`);
      return response.text();
    }));

    const items = xmlFeeds.flatMap(xml => {
      const matches = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
      return matches.map(item => ({
        title: tag(item, "title"),
        link: tag(item, "link"),
        source: tag(item, "source") || "Google News",
        date: tag(item, "pubDate")
      }));
    });

    const unique = [...new Map(
      items.filter(x => x.title && x.link)
        .map(x => [x.title, x])
    ).values()];

    unique.sort((a, b) => new Date(b.date) - new Date(a.date));

    return {
      statusCode: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "public, max-age=900, s-maxage=900"
      },
      body: JSON.stringify({
        news: unique.slice(0, 5),
        fetchedAt: new Date().toISOString()
      })
    };
  } catch (error) {
    return {
      statusCode: 502,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message })
    };
  }
};
