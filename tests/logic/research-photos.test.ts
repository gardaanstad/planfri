import { expect, test } from "bun:test";
import { creditIn } from "../../scripts/research-photos";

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
