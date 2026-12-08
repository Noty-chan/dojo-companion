import { describe, expect, it } from "vitest";
import type { BuilderData, CharacterBuild, LibraryItem } from "../types";
import { normalizeBuild, safeFileName, validateBuild, unsupportedBuildReason, skillsAfterFormChange } from "./build";

function item(partial: Partial<LibraryItem> & Pick<LibraryItem, "id" | "kind" | "nameRu">): LibraryItem {
  return {
    color: "#000",
    rules: { summary: "" },
    ...partial,
  };
}

const data: BuilderData = {
  items: [
    item({ id: "arc-a", kind: "archetype", nameRu: "Наставник", abilities: { адепт: "Способность Адепта" } }),
    item({ id: "arc-b", kind: "archetype", nameRu: "Кавалерист", abilities: { химера: "Способность Химеры" } }),
    item({ id: "form-1", kind: "form", nameRu: "Форма Стали" }),
    item({ id: "form-2", kind: "form", nameRu: "Форма Ветра" }),
    item({ id: "form-3", kind: "form", nameRu: "Форма Реки" }),
    item({ id: "style-a1", kind: "style", nameRu: "Стиль Пламени", family: "Наставник" }),
    item({ id: "style-a2", kind: "style", nameRu: "Стиль Грома", family: "Наставник" }),
    item({ id: "style-a3", kind: "style", nameRu: "Стиль Льда", family: "Наставник" }),
    item({ id: "style-b1", kind: "style", nameRu: "Стиль Копья", family: "Кавалерист" }),
    item({ id: "stat-1", kind: "stat", nameRu: "Массивная стать" }),
    item({ id: "skill-1", kind: "skill", nameRu: "Навык Стали", formId: "form-1" }),
    item({ id: "skill-2", kind: "skill", nameRu: "Навык Ветра", formId: "form-2" }),
    item({ id: "skill-3", kind: "skill", nameRu: "Навык Реки", formId: "form-3" }),
  ],
  sourceNotes: [],
};

function validAdeptBuild(): CharacterBuild {
  return normalizeBuild(data, {
    characterName: "Патти",
    creationPath: "adept",
    archetypeIds: ["arc-a"],
    statId: "stat-1",
    customSkill: "Чудаковатый картёжник",
    stances: [
      { id: "stance-1", name: "Стойка 1", formId: "form-1", styleId: "style-a1" },
      { id: "stance-2", name: "Стойка 2", formId: "form-2", styleId: "style-a2" },
      { id: "stance-3", name: "Стойка 3", formId: "form-3", styleId: "style-a3" },
    ],
  });
}

describe("смена формы и навыки", () => {
  it("убирает навык удалённой формы и восстанавливает его при возврате", () => {
    const build = validAdeptBuild();
    const stances = build.stances.map((s, i) => i === 0 ? { ...s, formId: undefined } : s);
    const skills = skillsAfterFormChange(data, build, stances);
    expect(skills).toEqual(["skill-2", "skill-3"]);
    expect(skillsAfterFormChange(data, { ...build, stances, skillIds: skills }, build.stances)).toEqual(["skill-1", "skill-2", "skill-3"]);
  });

  it("сохраняет замену навыка второй формы при удалении и возврате первой", () => {
    const build = { ...validAdeptBuild(), skillIds: ["skill-1", "extra", "skill-3"] };
    const stances = build.stances.map((s, i) => i === 0 ? { ...s, formId: undefined } : s);
    const skills = skillsAfterFormChange(data, build, stances);
    expect(skills).toEqual(expect.arrayContaining(["skill-3", "extra"]));
    expect(skills).not.toContain("skill-2");
    const restored = skillsAfterFormChange(data, { ...build, stances, skillIds: skills }, build.stances);
    expect(new Set(restored)).toEqual(new Set(["skill-1", "extra", "skill-3"]));
  });

  it("сбрасывает замену при удалении формы с заменённым навыком", () => {
    const build = { ...validAdeptBuild(), skillIds: ["skill-1", "extra", "skill-3"] };
    const stances = build.stances.map((s, i) => i === 1 ? { ...s, formId: undefined } : s);
    expect(skillsAfterFormChange(data, build, stances)).toEqual(["skill-1", "skill-3"]);
  });

  it("делает замену обычным навыком, если новую форму она даёт сама", () => {
    const build = { ...validAdeptBuild(), skillIds: ["skill-1", "extra", "skill-3"] };
    const extended = { ...data, items: [...data.items, item({ id: "form-4", kind: "form", nameRu: "Четвёртая" }), item({ id: "extra", kind: "skill", nameRu: "Другой", formId: "form-4" })] };
    const stances = build.stances.map((s, i) => i === 0 ? { ...s, formId: "form-4" } : s);
    expect(new Set(skillsAfterFormChange(extended, build, stances))).toEqual(new Set(["extra", "skill-2", "skill-3"]));
  });
});

describe("normalizeBuild", () => {
  it("сохраняет явно пустые навыки при повторной загрузке героя с формой", () => {
    const original = { ...validAdeptBuild(), skillIds: [] };
    const imported = normalizeBuild(data, JSON.parse(JSON.stringify(original)));
    expect(imported.skillIds).toEqual([]);
    expect(normalizeBuild(data, imported).skillIds).toEqual([]);
  });

  it("восстанавливает навыки форм в старой записи без поля skillIds", () => {
    const build = validAdeptBuild();
    const { skillIds: _omitted, ...legacy } = build;
    expect(normalizeBuild(data, legacy).skillIds).toEqual(["skill-1", "skill-2", "skill-3"]);
  });

  it("восстанавливает три стойки и подтягивает навыки форм", () => {
    const build = normalizeBuild(data, { stances: [{ id: "s", name: "Одна", formId: "form-1" }] });
    expect(build.stances).toHaveLength(3);
    expect(build.skillIds).toEqual(["skill-1"]);
  });

  it("обрезает архетипы по лимиту подхода", () => {
    const build = normalizeBuild(data, { creationPath: "adept", archetypeIds: ["arc-a", "arc-b"] });
    expect(build.archetypeIds).toEqual(["arc-a"]);
    expect(build.archetypeId).toBe("arc-a");
  });

  it("не падает на мусорном входе", () => {
    const build = normalizeBuild(data, { archetypeIds: "мусор" as never, skillIds: null as never });
    expect(build.archetypeIds).toEqual([]);
    expect(build.stances).toHaveLength(3);
  });
});

describe("validateBuild", () => {
  it("сообщает о недостающих формах и стилях Вихря отдельно, без фиксированных пар", () => {
    const build = { ...validAdeptBuild(), creationPath: "vortex" as const, stances: validAdeptBuild().stances.map((slot, index) => ({ ...slot, formId: index === 1 ? undefined : slot.formId, styleId: index === 2 ? undefined : slot.styleId })) };
    const issues = validateBuild(data, build);
    expect(issues).toContainEqual(expect.objectContaining({ title: "Не хватает форм Вихря", detail: "Выбрано 2 из 3 форм." }));
    expect(issues).toContainEqual(expect.objectContaining({ title: "Не хватает стилей Вихря", detail: "Выбрано 2 из 3 стилей." }));
    expect(issues.some((issue) => /Стойка \d не собрана/.test(issue.title))).toBe(false);
  });
  it.each(["adept", "vortex"] as const)("не подтверждает полную проверку Запретного стиля для %s", (creationPath) => {
    const forbiddenData: BuilderData = { ...data, items: [
      ...data.items,
      item({ id: "style-запретный-стиль", kind: "style", nameRu: "Запретный стиль", family: "Наставник" }),
    ] };
    const build = { ...validAdeptBuild(), creationPath };
    build.stances[0].styleId = "style-запретный-стиль";
    expect(validateBuild(forbiddenData, build)).toContainEqual(expect.objectContaining({
      level: "error", title: "Запретный стиль пока не поддержан полностью",
    }));
  });

  it("требует совпадения всех трёх архетипов Вихря с архетипами его стилей", () => {
    const vortexData: BuilderData = { ...data, items: [
      ...data.items,
      item({ id: "arc-c", kind: "archetype", nameRu: "Демон" }),
      item({ id: "arc-d", kind: "archetype", nameRu: "Танцующий в бою" }),
      item({ id: "style-c", kind: "style", nameRu: "Стиль Тени", family: "Демон" }),
      item({ id: "forbidden", kind: "style", nameRu: "Запретный стиль", family: "Танцующий в бою" }),
    ] };
    const build = normalizeBuild(vortexData, {
      ...validAdeptBuild(), creationPath: "vortex", archetypeIds: ["arc-a", "arc-b", "arc-c"],
      stances: [
        { id: "s1", name: "1", formId: "form-1", styleId: "style-a1" },
        { id: "s2", name: "2", formId: "form-2", styleId: "style-b1" },
        { id: "s3", name: "3", formId: "form-3", styleId: "style-c" },
      ],
    });
    const hasMismatch = () => validateBuild(vortexData, build).some((issue) => issue.title === "Способности Вихря не совпадают");
    expect(hasMismatch()).toBe(false);
    build.archetypeIds = ["arc-a", "arc-b", "arc-d"];
    expect(hasMismatch()).toBe(true);
    // Запретный стиль привязывает дополнительную форму, но не отменяет соответствие архетипов.
    build.stances[2].styleId = "forbidden";
    expect(hasMismatch()).toBe(false);
  });

  it("пропускает корректного Адепта без ошибок", () => {
    const issues = validateBuild(data, validAdeptBuild());
    expect(issues.filter((issue) => issue.level === "error")).toEqual([]);
  });

  it("ловит стиль не из архетипа Адепта", () => {
    const build = validAdeptBuild();
    build.stances[2].styleId = "style-b1";
    const titles = validateBuild(data, build).map((issue) => issue.title);
    expect(titles).toContain("Стиль не из архетипа");
  });

  it("ловит повтор формы", () => {
    const build = validAdeptBuild();
    build.stances[1].formId = "form-1";
    const titles = validateBuild(data, build).map((issue) => issue.title);
    expect(titles).toContain("Форма повторяется");
  });

  it("требует имя, стать и архетипы", () => {
    const titles = validateBuild(data, normalizeBuild(data, {})).map((issue) => issue.title);
    expect(titles).toContain("Нет имени");
    expect(titles).toContain("Нет стати");
    expect(titles).toContain("Архетипы не по книге");
  });

  it("разрешает заменить только один навык формы", () => {
    const build = validAdeptBuild();
    build.skillIds = ["skill-1", "skill-2", "skill-3"];
    build.stances[1].formId = undefined;
    build.stances[2].formId = undefined;
    const titles = validateBuild(data, build).map((issue) => issue.title);
    expect(titles).toContain("Слишком много замен навыков");
  });
});

describe("safeFileName", () => {
  it("вычищает запрещённые символы и пробелы", () => {
    expect(safeFileName('Гер*ой: "Тест"?')).toBe("Гер-ой-_-Тест-");
    expect(safeFileName("   ")).toBe("dojo-character");
  });
});


describe("unsupportedBuildReason", () => {
  it("accepts normal and legacy first-level builds", () => {
    expect(unsupportedBuildReason(validAdeptBuild())).toBeUndefined();
    expect(unsupportedBuildReason({ archetypeId: "arc-a", stances: [] })).toBeUndefined();
  });
  it("rejects versions and fields that normalization would lose", () => {
    expect(unsupportedBuildReason({ schemaVersion: 3 })).toBeTruthy();
    expect(unsupportedBuildReason({ level: 4 })).toBeTruthy();
    expect(unsupportedBuildReason({ creationPath: "adept", archetypeIds: ["a", "b"] })).toBeTruthy();
    expect(unsupportedBuildReason({ stances: [{}, {}, {}, {}] })).toBeTruthy();
    expect(unsupportedBuildReason({ skillIds: ["a", "b", "c", "d"] })).toBeTruthy();
    expect(unsupportedBuildReason({ stances: "invalid" })).toBeTruthy();
    expect(unsupportedBuildReason({ stances: [{ id: "s", name: "s", extraForm: "f" }] })).toBeTruthy();
  });
});
