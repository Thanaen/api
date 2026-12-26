import { parse } from "node-html-parser";

import { cached, INCOMPLETE_TTL_MS, type TimestampedResult } from "../../cache";
import { track, trackedFetch } from "../../telemetry";
import { secondsUntilNextSaturday1am } from "./cache";
import type { CompositionItem, PanierDetail, PanierSummary } from "./model";

const BASE_URL = "https://www.panierdeladour.com";
const LISTING_PATH = "/5-les-paniers-de-saison";
export const LISTING_CACHE_KEY = "paniers:list";
export const detailCacheKey = (id: number) => `paniers:detail:${id}`;
const FETCH_TIMEOUT = 10_000;
const SOURCE = "panierdeladour";

export function parsePrice(text: string): number {
  const cleaned = text.replace(/\s/g, "").replace("€", "").replace(",", ".");
  return parseFloat(cleaned);
}

async function fetchPage(url: string): Promise<string> {
  const response = await trackedFetch(SOURCE, url, FETCH_TIMEOUT);
  return await response.text();
}

export function parseListingHtml(html: string): { paniers: PanierSummary[]; complete: boolean } {
  const root = parse(html);
  const seen = new Set<number>();
  const paniers: PanierSummary[] = [];

  for (const el of root.querySelectorAll(".product-miniature.js-product-miniature")) {
    const id = Number(el.getAttribute("data-id-product"));
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const nameEl = el.querySelector(".product_name a");
    const name = nameEl?.text.trim() ?? "";
    const url = nameEl?.getAttribute("href") ?? "";
    const priceText = el.querySelector(".price")?.text ?? "";
    const price = parsePrice(priceText);
    const imageUrl = el.querySelector(".cover_image img")?.getAttribute("src") ?? "";

    // One basket without a usable price must not take the other ones down.
    if (!Number.isFinite(price)) {
      track("panier_skipped", { id, price_text: priceText });
      continue;
    }

    paniers.push({
      id,
      name,
      price,
      url,
      imageUrl,
    });
  }

  if (paniers.length === 0) throw new Error("No basket found on the listing page");
  return { paniers, complete: paniers.length === seen.size };
}

export function parseDetailHtml(html: string, id: number): Omit<PanierDetail, "id"> {
  const root = parse(html);

  const name = root.querySelector('h1.h1[itemprop="name"]')?.text.trim() ?? "";
  const price = parsePrice(
    root.querySelector('span[itemprop="price"]')?.getAttribute("content") ?? "",
  );
  if (!name || !Number.isFinite(price)) throw new Error(`No basket found on the page of ${id}`);

  const descDiv = root.querySelector(`#product-description-short-${id}[itemprop="description"]`);
  const fullText = descDiv?.text ?? "";

  const descriptionMatch = descDiv?.querySelector("p")?.text.trim() ?? "";
  const weightMatch = fullText.match(/environ\s+\d+(?:[.,]\d+)?\s*kg/i);
  const servingsMatch = fullText.match(/pour\s+\d+\s+(?:.{1,20}?\s)?personnes?\b/i);

  const composition: CompositionItem[] = [];
  if (descDiv) {
    for (const row of descDiv.querySelectorAll("table tr")) {
      const cells = row.querySelectorAll("td");
      if (cells.length >= 2) {
        const itemName = cells[0].text.trim();
        const origin = cells[1].text.trim();
        if (itemName) {
          composition.push({ name: itemName, origin });
        }
      }
    }
  }

  const imageUrl = root.querySelector(".js-qv-product-cover")?.getAttribute("src") ?? "";

  return {
    name,
    price,
    description: descriptionMatch,
    weight: weightMatch?.[0] ?? "",
    servings: servingsMatch?.[0] ?? "",
    imageUrl,
    composition,
  };
}

const untilNextResetMs = () => secondsUntilNextSaturday1am() * 1000;

export abstract class PanierService {
  static list(): Promise<TimestampedResult<PanierSummary[]>> {
    return cached(LISTING_CACHE_KEY, async () => {
      const { paniers, complete } = parseListingHtml(await fetchPage(BASE_URL + LISTING_PATH));
      return { data: paniers, ttlMs: complete ? untilNextResetMs() : INCOMPLETE_TTL_MS };
    });
  }

  static async detail(id: number): Promise<TimestampedResult<PanierDetail> | null> {
    const { data: paniers } = await this.list();
    const panier = paniers.find((p) => p.id === id);
    if (!panier) return null;

    return cached(detailCacheKey(id), async () => ({
      data: { id, ...parseDetailHtml(await fetchPage(panier.url), id) },
      ttlMs: untilNextResetMs(),
    }));
  }
}
