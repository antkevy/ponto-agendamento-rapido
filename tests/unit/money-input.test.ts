import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parsePriceBRL } from "../../src/lib/deposit.ts";
import { formatPriceOnBlur, maskPercentInput, maskPriceInput } from "../../src/lib/money-input.ts";

describe("maskPriceInput", () => {
  test("digitar dígito a dígito mantém o valor", () => {
    let value = "";
    for (const key of "1234,56") {
      value = maskPriceInput(value + key);
    }
    assert.equal(value, "1234,56");
    assert.equal(parsePriceBRL(value), 123456);
  });

  test("apagar volta sem travar", () => {
    assert.equal(maskPriceInput("1234,5"), "1234,5");
    assert.equal(maskPriceInput("1234,"), "1234,");
    assert.equal(maskPriceInput("1234"), "1234");
    assert.equal(maskPriceInput(""), "");
  });

  test("colar formatos comuns normaliza para o mesmo centavo", () => {
    assert.equal(maskPriceInput("1.234,56"), "1234,56");
    assert.equal(parsePriceBRL(maskPriceInput("1.234,56")), 123456);
    assert.equal(maskPriceInput("12,5"), "12,5");
    assert.equal(parsePriceBRL(maskPriceInput("12,5")), 1250);
    assert.equal(maskPriceInput("12.50"), "12,50");
    assert.equal(parsePriceBRL(maskPriceInput("12.50")), 1250);
    assert.equal(maskPriceInput("R$ 30,00"), "30,00");
    assert.equal(parsePriceBRL(maskPriceInput("R$ 30,00")), 3000);
    assert.equal(maskPriceInput("1.234"), "1234");
    assert.equal(parsePriceBRL(maskPriceInput("1.234")), 123400);
  });

  test("vazio e zero não viram valor inventado", () => {
    assert.equal(maskPriceInput(""), "");
    assert.equal(maskPriceInput("   "), "");
    assert.equal(maskPriceInput("0"), "0");
    assert.equal(parsePriceBRL(maskPriceInput("0")), 0);
    assert.equal(maskPriceInput("0,00"), "0,00");
    assert.equal(parsePriceBRL(maskPriceInput("0,00")), 0);
  });

  test("entradas já válidas no parse atual ficam idênticas em centavos", () => {
    for (const valid of ["5", "12,5", "12,50", "0,99", "1234567,89", "30.5"]) {
      assert.equal(
        parsePriceBRL(maskPriceInput(valid)),
        parsePriceBRL(valid),
        `valor mudou para ${valid}`,
      );
    }
  });

  test("limita casas decimais e dígitos inteiros como o parse", () => {
    assert.equal(maskPriceInput("12,345"), "12,34");
    assert.equal(maskPriceInput("12345678"), "1234567");
    assert.equal(maskPriceInput("abc"), "");
    assert.equal(maskPriceInput(",5"), "0,5");
  });
});

describe("formatPriceOnBlur", () => {
  test("completa as casas decimais ao sair do campo", () => {
    assert.equal(formatPriceOnBlur("12,5"), "12,50");
    assert.equal(formatPriceOnBlur("12,"), "12,00");
    assert.equal(formatPriceOnBlur("12"), "12,00");
    assert.equal(formatPriceOnBlur("1.234,56"), "1234,56");
    assert.equal(formatPriceOnBlur(""), "");
    assert.equal(parsePriceBRL(formatPriceOnBlur("12,5")), 1250);
  });
});

describe("maskPercentInput", () => {
  test("porcentagem com vírgula opcional, sem teto na máscara", () => {
    assert.equal(maskPercentInput("30"), "30");
    assert.equal(maskPercentInput("12,5"), "12,5");
    assert.equal(maskPercentInput("12.5%"), "12,5");
    assert.equal(maskPercentInput(""), "");
    assert.equal(maskPercentInput("0"), "0");
  });
});
