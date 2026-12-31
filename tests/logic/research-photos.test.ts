import { expect, test } from "bun:test";
import { altoText } from "../../scripts/research-nb";
import { authorName, creditIn, smaller } from "../../scripts/research-photos";

test("a caption's credit is whom it names, never what the picture shows", () => {
  expect(creditIn("Foto: Trond Isaksen / Bane NOR")).toBe("Trond Isaksen / Bane NOR");
  expect(creditIn("Ny stasjon. (Foto Trond Isaksen)")).toBe("Trond Isaksen");
  expect(creditIn("Bru over fjorden © Snøhetta")).toBe("Snøhetta");
  expect(creditIn("Bildet er tatt april 2026. Bilde: Ola Nordmann")).toBe("Ola Nordmann");
  expect(creditIn("Illustrasjon av hvordan stasjonen kan se ut. Foto: Bane NOR")).toBe("Bane NOR");
  expect(creditIn("Illustrasjon som viser gata. Kreditering: Norconsult - Klikk for stort bilde")).toBe("Norconsult");
  expect(creditIn("Skissen viser østsiden. Bilde: Illustrasjon: CF Møller")).toBe("CF Møller");
  for (const words of ["Illustrasjon av nye Ski torg", "Illustrasjonen viser broen", "Bildet viser kart", "Illustrasjonsbilde fra Verpen"])
    expect(creditIn(words)).toBeUndefined();
});

test("a Commons author is a name, without a template's requests or addresses", () => {
  expect(authorName("Krg This photo was taken by Karl Ragnar Gjertsen . Please credit this photo Karl Ragnar Gjertsen in the immediate vicinity of the image.")).toBe("Karl Ragnar Gjertsen");
  expect(authorName("Ingen maskinlesbar opphavsperson oppgitt. Jarvin er antatt opphavsperson, basert på opplysninger om opphavsrett.")).toBe("Jarvin");
  expect(authorName("No machine-readable author provided. Eao~commonswiki assumed (based on copyright claims).")).toBe("Eao~commonswiki");
  expect(authorName("Kabelleger / David Gubler ( https://www.bahnbilder.ch )")).toBe("Kabelleger / David Gubler");
  expect(authorName("Foo-Bar")).toBe("Foo-Bar");
});

test("a sheet's small picture is a size Wikimedia keeps, never the original", () => {
  const small = "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/ef/Skrukli.jpg/500px-Skrukli.jpg";
  expect(smaller({ url: "https://upload.wikimedia.org/wikipedia/commons/e/ef/Skrukli.jpg", width: 1200 })).toBe(small);
  expect(smaller({ url: small.replace("500px", "1920px"), width: 1920 })).toBe(small);
  expect(smaller({ url: "https://www.banenor.no/a.jpg", width: 1920 })).toBe("https://www.banenor.no/a.jpg");
});

test("a scanned page reads as paragraphs, words split over two lines whole", () => {
  const word = (attributes: string) => `<String ${attributes}/>`;
  const block = (...words: string[]) => `<TextBlock ID="B">${words.join("<SP/>")}</TextBlock>`;
  expect(
    altoText(
      block(word('CONTENT="Brua"'), word('SUBS_TYPE="HypPart1" SUBS_CONTENT="åpnes" CONTENT="åp"'), word('SUBS_TYPE="HypPart2" SUBS_CONTENT="åpnes" CONTENT="nes"')) +
        block(word('CONTENT="Aas &amp; Co"'), word('CONTENT="byg-"'), word('CONTENT="ger"')),
    ),
  ).toBe("Brua åpnes\n\nAas & Co bygger");
});
