import { describe, expect, test } from "bun:test";

import { parseDetailHtml, parseListingHtml, parsePrice } from "../src/modules/paniers/service";

const listingHtml = await Bun.file("test/fixtures/listing.html").text();
const detailHtml = await Bun.file("test/fixtures/detail.html").text();
const detailNoCompHtml = await Bun.file("test/fixtures/detail-no-composition.html").text();

describe("parsePrice", () => {
  test.each([
    ["15,00 €", 15],
    ["20,00 €", 20],
    ["1 000,50 €", 1000.5],
    ["34,00\u00a0€", 34],
    ["0", 0],
  ])("parses %s to %d", (input, expected) => {
    expect(parsePrice(input)).toBe(expected);
  });
});

describe("parseListingHtml", () => {
  test("returns each product once, in page order", () => {
    const { paniers, complete } = parseListingHtml(listingHtml);
    expect(complete).toBe(true);
    expect(paniers.map(({ id, price }) => [id, price])).toEqual([
      [3, 15],
      [2, 20],
      [4, 30],
    ]);
    expect(paniers[0]).toEqual({
      id: 3,
      name: "LE PETIT PANIER",
      price: 15,
      url: "https://www.panierdeladour.com/les-paniers-de-saison/3-le-panier-duo.html",
      imageUrl: "https://www.panierdeladour.com/618-home_default/le-panier-duo.jpg",
    });
  });

  test("skips a basket whose price can't be read", () => {
    const unreadable = listingHtml.replace(/15,00/g, "Prix sur demande");
    const { paniers, complete } = parseListingHtml(unreadable);
    expect(paniers.map(({ id }) => id)).toEqual([2, 4]);
    expect(complete).toBe(false);

    const missing = listingHtml.replace('class="price"', "");
    expect(parseListingHtml(missing).paniers.map(({ id }) => id)).toEqual([2, 4]);
  });

  test("rejects a page without baskets, such as a maintenance page", () => {
    expect(() => parseListingHtml("<html><body></body></html>")).toThrow();
  });
});

describe("parseDetailHtml", () => {
  test("extracts every field", () => {
    expect(parseDetailHtml(detailHtml, 1)).toEqual({
      name: "LE PANIER BIO",
      price: 20,
      description: expect.stringContaining("Assortiment de fruits et légumes"),
      weight: "ENVIRON 4 KG",
      servings: "pour 1 à 2 personnes",
      imageUrl: "https://www.panierdeladour.com/617-large_default/le-panier-bio.jpg",
      composition: [
        { name: "THYM", origin: "Landes 40" },
        { name: "BETTERAVE CRUE", origin: "Landes 40" },
        { name: "PANAIS", origin: "Sud-ouest" },
        { name: "POMELO", origin: "Espagne" },
      ],
    });
  });

  test("handles product page without composition table", () => {
    const noComp = parseDetailHtml(detailNoCompHtml, 360);
    expect(noComp.name).toBe("CORBEILLE DE FRUIT A OFFRIR");
    expect(noComp.price).toBe(34);
    expect(noComp.composition).toEqual([]);
  });

  test.each([
    ["pour 4 personnes", "environ 4.5 kg"],
    ["pour 4 à 5 personnes", "environ 4,5 kg"],
    ["pour 1 personne", "environ 4 kg"],
  ])("reads %s, %s", (servings, weight) => {
    const html = detailHtml
      .replace(/pour 1 à 2 personnes/i, servings)
      .replace(/environ 4 kg/i, weight);
    expect(parseDetailHtml(html, 1)).toMatchObject({ servings, weight });
  });

  test("rejects a page without a basket", () => {
    expect(() => parseDetailHtml("<html><body></body></html>", 1)).toThrow();
  });

  test("handles missing description div gracefully", () => {
    const result = parseDetailHtml(detailHtml, 999);
    expect(result.description).toBe("");
    expect(result.weight).toBe("");
    expect(result.servings).toBe("");
    expect(result.composition).toEqual([]);
  });
});
