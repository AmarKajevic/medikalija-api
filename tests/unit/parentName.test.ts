// Ime jednog roditelja u obrascima se izvodi iz imena oca ili majke (ne kuca se posebno).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parentFirstName } from "../../services/social/mergeFields.js";

test("ime jednog roditelja: iz oca, pa iz majke, a ranije upisano samo kad njih nema", () => {
  assert.equal(parentFirstName({ fatherName: "Ilić Marko" }, "Ilić"), "Marko");
  assert.equal(parentFirstName({ fatherName: "Marko Ilić" }, "Ilić"), "Marko", "redosled nije bitan kad je prezime isto kao korisnikovo");
  assert.equal(parentFirstName({ fatherName: "Petrović Jovan" }, "Ilić"), "Jovan", "drugo prezime: prva reč je prezime");
  assert.equal(parentFirstName({ fatherName: "Marko" }, "Ilić"), "Marko");
  assert.equal(parentFirstName({ fatherName: "", motherName: "Ilić Ana" }, "Ilić"), "Ana");
  assert.equal(parentFirstName({ parentName: "Milan" }, "Ilić"), "Milan");
  assert.equal(parentFirstName({ fatherName: "Ilić Marko", parentName: "Milan" }, "Ilić"), "Marko", "otac ima prednost nad starim unosom");
  assert.equal(parentFirstName({}, "Ilić"), "");
  // "Ime Prezime" sa greškom u prezimenu (Kapetaanović) i bez kvačica
  assert.equal(parentFirstName({ fatherName: "Milomir Kapetaanović" }, "Kapetanović"), "Milomir");
  assert.equal(parentFirstName({ fatherName: "Milomir Kapetanovic" }, "Kapetanović"), "Milomir");
  // Drugo prezime u obliku "Ime Prezime": reč na -ić je prezime
  assert.equal(parentFirstName({ fatherName: "Jovan Petrović" }, "Ilić"), "Jovan");
});
