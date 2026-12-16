import { XMLParser } from "fast-xml-parser";
import { fetchText, stripHtml, decodeEntities } from "./util.mjs";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  textNodeName: "#text",
  cdataPropName: false,
  processEntities: false,
});

const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const txt = (x) => {
  if (x == null) return "";
  if (typeof x === "string" || typeof x === "number") return String(x);
  if (Array.isArray(x)) return txt(x[0]);
  return String(x["#text"] ?? "");
};

function atomLink(links) {
  const list = arr(links);
  const alt = list.find((l) => !l["@rel"] || l["@rel"] === "alternate") ?? list[0];
  return typeof alt === "string" ? alt : alt?.["@href"] ?? "";
}

function imageOf(item) {
  const media = arr(item["media:content"]).concat(arr(item["media:thumbnail"]));
  const m = media.find((x) => x?.["@url"] && (!x["@medium"] || x["@medium"] === "image"));
  if (m) return m["@url"];
  const enc = arr(item.enclosure).find((e) => String(e?.["@type"] ?? "").startsWith("image"));
  if (enc) return enc["@url"];
  const html = txt(item["content:encoded"]) || txt(item.description) || txt(item.content);
  const img = decodeEntities(html).match(/<img[^>]+src=["']([^"']+)["']/i);
  return img ? img[1] : "";
}

/** Lit un flux RSS 2.0 ou Atom et renvoie des items normalisés. */
export async function fetchFeed(source) {
  const { text } = await fetchText(source.url, {
    accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
  });
  const doc = parser.parse(text);

  let raw = [];
  if (doc.rss?.channel) raw = arr(doc.rss.channel.item);
  else if (doc.feed) raw = arr(doc.feed.entry);
  else if (doc["rdf:RDF"]) raw = arr(doc["rdf:RDF"].item);
  else throw new Error("Format de flux inconnu");

  return raw
    .map((it) => {
      const isAtom = !!doc.feed;
      const url = isAtom ? atomLink(it.link) : txt(it.link) || txt(it.guid);
      const dateStr = txt(it.pubDate) || txt(it.published) || txt(it.updated) || txt(it["dc:date"]);
      const date = dateStr ? new Date(dateStr) : null;
      const descHtml = txt(it.description) || txt(it.summary) || txt(it["content:encoded"]) || txt(it.content);
      return {
        title: stripHtml(decodeEntities(txt(it.title))),
        url: url.trim(),
        description: stripHtml(decodeEntities(descHtml)).slice(0, 600),
        date: date && !isNaN(date) ? date.toISOString() : null,
        image: imageOf(it),
        sourceName: source.name,
        sourceType: source.type,
        lang: source.lang,
        aiFocused: !!source.aiFocused,
        origin: "rss",
      };
    })
    .filter((it) => it.title && it.url);
}
