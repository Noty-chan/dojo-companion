import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clipboard,
  Moon,
  Route,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";
import { seedData, emptyBuild } from "./data/seedData";
import type { BuilderData, CharacterBuild, CreationPath, EnemyBuild, EnemyScaleId, LibraryItem, LibraryKind, MediaAsset, ReferenceSection } from "./types";
import {
  archetypeAbility,
  archetypesForBuild,
  buildTitle,
  creationPathDescriptions,
  creationPathLabels,
  creationPathLimit,
  derivedSkillIds,
  formSkillForForm,
  itemById,
  itemsByKind,
  kindLabels,
  normalizeBuild,
  unsupportedBuildReason,
  safeFileName,
  skillsAfterFormChange,
  validateBuild,
} from "./utils/build";
import type { AppMode, EncounterPreset, EnemyResolved, HeroRuntime, HeroSection, Party, SavedHero, SceneState, WorkshopSection } from "./appTypes";
import { emptyDiscordSettings, enemyEmbed, heroEmbed, isValidWebhookUrl, partyEmbed, sceneEmbed, sendDiscordEmbed, type DiscordEmbed, type DiscordSettings } from "./utils/discord";
import { loadCloudConfig, pullSnapshot, pushSnapshot, saveCloudConfig, type CloudConfig, type CloudSnapshot } from "./utils/cloud";
import { clampCount, emptyEnemyTokens, enemyScales, normalizeEnemyBuild, scaleById } from "./utils/enemy";
import { enemyPlainText, resolveEnemyBuild } from "./utils/enemyResolve";
import { sceneParameterSummary } from "./utils/scene";
import {
  AbilityBlock,
  BuildSlot,
  CollapsibleBlock,
  EmptyHint,
  ExportPanel,
  ItemBadges,
  NumberField,
  RulesPanel,
  SectionSwitch,
  SkillPill,
  StepHeader,
  categoryOrder,
  libraryMeta,
} from "./components/shared";
import { QuickReferencePanel, ReferenceDashboard, ReferenceReader, ReferenceStats } from "./components/reference";
import { EnemySide, EnemyWorkspace } from "./components/workshop";
import { CharacterSheetWorkspace, HomeDashboard, ImportExportSide, ImportExportWorkspace, SavedHeroesWorkspace } from "./components/sections";
import { downloadText, runExport } from "./utils/exporters";
import { deleteMediaAsset as deleteMediaAssetFromDb, loadMediaAssets as loadMediaAssetsFromDb, putMediaAsset } from "./utils/mediaStore";
import { downloadPortableCardPng, extractPortablePayload, readFileAsDataUrl } from "./utils/portablePng";
import "./styles.css";

const stepOrder = [
  { id: "path", label: "Подход" },
  { id: "archetypes", label: "Архетипы" },
  { id: "stances", label: "Стойки" },
  { id: "stat", label: "Стать" },
  { id: "skills", label: "Навыки" },
  { id: "export", label: "Проверка" },
] as const;

const vortexStepOrder = [
  { id: "path", label: "Подход" },
  { id: "styles", label: "Стили" },
  { id: "archetypes", label: "Способности" },
  { id: "forms", label: "Формы" },
  { id: "stat", label: "Стать" },
  { id: "skills", label: "Навыки" },
  { id: "export", label: "Проверка" },
] as const;

type StepId = (typeof stepOrder)[number]["id"] | (typeof vortexStepOrder)[number]["id"];

// Хаб-модель: внутри раздела нет глобальной навигации по разделам — только имя
// текущего раздела и кнопка «На главную». Класс задаёт категорийный цвет (как манифактуры в COMP/CON).
const sectionHeaderMeta: Record<Exclude<AppMode, "home">, { title: string; tag: string; accentClass: string }> = {
  heroes: { title: "Герои", tag: "HEROES", accentClass: "heroes" },
  reference: { title: "Справочник", tag: "REFERENCE", accentClass: "reference" },
  workshop: { title: "Мастерская", tag: "WORKSHOP", accentClass: "workshop" },
  io: { title: "Экспорт / импорт", tag: "DATA", accentClass: "io" },
};

const savedHeroesStorageKey = "panic-dojo.saved-heroes.v1";
const sceneStorageKey = "panic-dojo.scene.v1";
const enemyBuildStorageKey = "panic-dojo.enemy-build.v1";
const enemyRosterStorageKey = "panic-dojo.enemy-roster.v1";
const encounterPresetsStorageKey = "panic-dojo.encounter-presets.v1";
const currentBuildStorageKey = "panic-dojo.current-build.v1";
const currentHeroIdentityKey = "panic-dojo.current-hero-id.v1";
const heroRuntimeStorageKey = "panic-dojo.hero-runtime.v1";
const partiesStorageKey = "panic-dojo.parties.v1";
const activePartyStorageKey = "panic-dojo.active-party.v1";
const discordStorageKey = "panic-dojo.discord.v1";

function makeId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function emptyEnemyBuild(): EnemyBuild {
  const scale = scaleById("feather");
  return {
    schemaVersion: 1,
    id: makeId("enemy"),
    name: "Новый враг",
    level: 1,
    kind: "boss",
    scaleId: "feather",
    count: 1,
    hpMax: scale.hp,
    hpCurrent: scale.hp,
    shield: 0,
    armorSpent: false,
    armorState: "none",
    tokens: { ...emptyEnemyTokens },
    notes: "",
    updatedAt: new Date().toISOString(),
  };
}

function emptyHeroRuntime(): HeroRuntime {
  return {
    hpMax: 6,
    hpCurrent: 6,
    shield: 0,
    armorSpent: false,
    tokens: { ...emptyEnemyTokens },
    notes: "",
  };
}

function emptySceneState(): SceneState {
  return {
    name: "Новая сцена",
    scaleId: "feather",
    arenaParameterIds: [],
    tiltedParameterIds: [],
    victoryParameterId: "battle-parameters-последний-выживший",
    objective: "",
    location: "",
    stakes: "",
    reasons: "",
    setupConditions: "",
    notes: "",
    plan: "",
  };
}

function loadSavedHeroes(): SavedHero[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(savedHeroesStorageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === "string" && item.build);
  } catch {
    return [];
  }
}

function loadSceneState(): SceneState {
  if (typeof window === "undefined") return emptySceneState();
  try {
    const raw = window.localStorage.getItem(sceneStorageKey);
    if (!raw) return emptySceneState();
    return { ...emptySceneState(), ...JSON.parse(raw) };
  } catch {
    return emptySceneState();
  }
}

function loadEnemyBuild(): EnemyBuild {
  if (typeof window === "undefined") return emptyEnemyBuild();
  try {
    const raw = window.localStorage.getItem(enemyBuildStorageKey);
    if (!raw) return emptyEnemyBuild();
    return normalizeEnemyBuild({ ...emptyEnemyBuild(), ...JSON.parse(raw) });
  } catch {
    return emptyEnemyBuild();
  }
}

function loadEnemyRoster(): EnemyBuild[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(enemyRosterStorageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === "string")
      .map((item) => normalizeEnemyBuild({ ...emptyEnemyBuild(), ...item }));
  } catch {
    return [];
  }
}

function protectedSavedHeroes(): { raw: string; reason: string } | undefined {
  try {
    const raw = window.localStorage.getItem(savedHeroesStorageKey);
    if (!raw) return undefined;
    try {
      const entries: unknown = JSON.parse(raw);
      if (!Array.isArray(entries) || entries.length > 24 || entries.some((item) => !item || typeof item !== "object" || typeof item.id !== "string" || !item.build || unsupportedBuildReason(item.build))) return { raw, reason: "Картотека содержит записи неизвестного формата" };
      if (new Set(entries.map((item) => item.id)).size !== entries.length) return { raw, reason: "В картотеке повторяются идентификаторы" };
      return undefined;
    } catch { return { raw, reason: "Повреждённые данные картотеки" }; }
  } catch { return undefined; }
}

function protectedCurrentBuild(): { raw: string; reason: string } | undefined {
  try {
    const raw = window.localStorage.getItem(currentBuildStorageKey);
    if (!raw) return undefined;
    try {
      const reason = unsupportedBuildReason(JSON.parse(raw));
      return reason ? { raw, reason } : undefined;
    } catch { return { raw, reason: "Повреждённые данные героя" }; }
  } catch { return undefined; }
}

function legacyCurrentBuild(): string | undefined {
  try {
    const raw = window.localStorage.getItem(currentBuildStorageKey);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (unsupportedBuildReason(parsed)) return undefined;
    return (parsed as Record<string, unknown>).skillIds === undefined ? raw : undefined;
  } catch { return undefined; }
}

// Текущий герой в билдере: до этого сцена и враг переживали F5, а недособранный герой — нет.
// Нормализуем на seed-данных; после загрузки builder-data.json билд нормализуется повторно.
function loadCurrentBuild(): CharacterBuild {
  if (typeof window === "undefined") return emptyBuild();
  try {
    const raw = window.localStorage.getItem(currentBuildStorageKey);
    if (!raw) return emptyBuild();
    const parsed: unknown = JSON.parse(raw);
    if (unsupportedBuildReason(parsed)) return emptyBuild();
    return normalizeBuild(seedData, parsed as Partial<CharacterBuild>);
  } catch {
    return emptyBuild();
  }
}

function loadHeroRuntime(): HeroRuntime {
  if (typeof window === "undefined") return emptyHeroRuntime();
  try {
    const raw = window.localStorage.getItem(heroRuntimeStorageKey);
    if (!raw) return emptyHeroRuntime();
    const parsed = JSON.parse(raw);
    return {
      ...emptyHeroRuntime(),
      ...parsed,
      tokens: { ...emptyEnemyTokens, ...(parsed?.tokens ?? {}) },
    };
  } catch {
    return emptyHeroRuntime();
  }
}

function normalizeParty(record: Partial<Party>): Party {
  return {
    id: typeof record.id === "string" ? record.id : makeId("party"),
    name: typeof record.name === "string" ? record.name : "Новая пачка",
    notes: typeof record.notes === "string" ? record.notes : "",
    heroIds: Array.isArray(record.heroIds) ? record.heroIds.filter((id) => typeof id === "string") : [],
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
  };
}

function loadParties(): Party[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(partiesStorageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === "string").map(normalizeParty);
  } catch {
    return [];
  }
}

function loadDiscordSettings(): DiscordSettings {
  if (typeof window === "undefined") return { ...emptyDiscordSettings };
  try {
    const raw = window.localStorage.getItem(discordStorageKey);
    if (!raw) return { ...emptyDiscordSettings };
    return { ...emptyDiscordSettings, ...JSON.parse(raw) };
  } catch {
    return { ...emptyDiscordSettings };
  }
}

function loadEncounterPresets(): EncounterPreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(encounterPresetsStorageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === "string" && Array.isArray(item.roster));
  } catch {
    return [];
  }
}

function App() {
  const [data, setData] = useState(seedData);
  const [dataReady, setDataReady] = useState(false);
  const [activeMode, setActiveMode] = useState<AppMode>("home");
  const [heroSection, setHeroSection] = useState<HeroSection>("builder");
  const [workshopSection, setWorkshopSection] = useState<WorkshopSection>("enemy");
  const [enemyBuild, setEnemyBuild] = useState<EnemyBuild>(() => loadEnemyBuild());
  const [enemyRoster, setEnemyRoster] = useState<EnemyBuild[]>(() => loadEnemyRoster());
  const [sceneState, setSceneState] = useState<SceneState>(() => loadSceneState());
  const [encounterPresets, setEncounterPresets] = useState<EncounterPreset[]>(() => loadEncounterPresets());
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);
  const [protectedBuild] = useState(() => protectedCurrentBuild());
  const [protectedHeroes] = useState(() => protectedSavedHeroes());
  const [legacyBuild] = useState(() => legacyCurrentBuild());
  const [legacyReady, setLegacyReady] = useState(() => !legacyBuild);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [build, setBuild] = useState<CharacterBuild>(() => loadCurrentBuild());
  const [savedHeroes, setSavedHeroes] = useState<SavedHero[]>(() => loadSavedHeroes());
  const [activeSavedHeroId, setActiveSavedHeroId] = useState<string | undefined>(() => {
    try {
      const identity = JSON.parse(window.localStorage.getItem(currentHeroIdentityKey) ?? "null");
      const current = loadCurrentBuild();
      return identity && typeof identity.id === "string" && identity.updatedAt === current.updatedAt && loadSavedHeroes().some((hero) => hero.id === identity.id) ? identity.id : undefined;
    } catch { return undefined; }
  });
  const [heroRuntime, setHeroRuntime] = useState<HeroRuntime>(() => loadHeroRuntime());
  const [parties, setParties] = useState<Party[]>(() => loadParties());
  const [activePartyId, setActivePartyId] = useState<string | undefined>(() => {
    try {
      return window.localStorage.getItem(activePartyStorageKey) ?? undefined;
    } catch {
      return undefined;
    }
  });
  const [discordSettings, setDiscordSettings] = useState<DiscordSettings>(() => loadDiscordSettings());
  const [cloudConfig, setCloudConfigState] = useState<CloudConfig | undefined>(() =>
    typeof window === "undefined" ? undefined : loadCloudConfig(),
  );
  const [cloudUserEmail, setCloudUserEmail] = useState<string | undefined>();
  const [cloudBusy, setCloudBusy] = useState(false);
  const [activeKind, setActiveKind] = useState<LibraryKind>("archetype");
  const [activeReferenceSectionId, setActiveReferenceSectionId] = useState<string | undefined>();
  const referenceReaderRef = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("dojo-theme") : null;
    return saved === "light" ? "light" : "dark";
  });
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("dojo-theme", theme); } catch { /* ignore */ }
  }, [theme]);
  const [activeStep, setActiveStep] = useState<StepId>("path");
  const currentSteps: readonly { id: StepId; label: string }[] = build.creationPath === "vortex" ? vortexStepOrder : stepOrder;
  useEffect(() => {
    if (!currentSteps.some((step) => step.id === activeStep)) setActiveStep("path");
  }, [activeStep, currentSteps]);
  const [activeStanceId, setActiveStanceId] = useState("stance-1");
  useEffect(() => {
    if (!build.stances.some((stance) => stance.id === activeStanceId) && build.stances[0]) {
      setActiveStanceId(build.stances[0].id);
    }
  }, [build.stances, activeStanceId]);
  const [inspectedItemId, setInspectedItemId] = useState<string | undefined>();
  const [showItemDetails, setShowItemDetails] = useState(false);
  const itemDetailsDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = itemDetailsDialog.current;
    if (!dialog) return;
    if (showItemDetails && !dialog.open) dialog.showModal();
    if (!showItemDetails && dialog.open) dialog.close();
  }, [showItemDetails]);
  const [query, setQuery] = useState("");
  useEffect(() => { setQuery(""); }, [activeStep, activeKind]);
  const [pendingSkillId, setPendingSkillId] = useState<string | undefined>();
  const formSelectionKey = build.stances.map((stance) => `${stance.id}:${stance.formId ?? ""}`).join("|");
  useEffect(() => { setPendingSkillId(undefined); }, [activeStep, activeSavedHeroId, activeMode, heroSection, build.creationPath, formSelectionKey]);
  const [importMessage, setImportMessage] = useState("");
  const importQueue = useRef<{ files: File[]; index: number } | null>(null);
  const importRunning = useRef(false);
  const [importQueueStep, setImportQueueStep] = useState(0);

  // Start the next file only after React has committed the preceding import.
  useEffect(() => {
    const batch = importQueue.current;
    if (!batch || importRunning.current) return;
    const file = batch.files[batch.index];
    if (!file) return;
    importRunning.current = true;
    void importPortableFile(file).then((accepted) => {
      if (!accepted) {
        importQueue.current = null;
        setImportMessage(`Импорт остановлен пользователем на «${file.name}». Обработано файлов: ${batch.index} из ${batch.files.length}.`);
      } else {
        batch.index += 1;
        if (batch.index === batch.files.length) {
          importQueue.current = null;
          if (batch.files.length > 1) setImportMessage(`Импорт завершён: ${batch.index} файлов.`);
        }
      }
    }).catch((error: unknown) => {
      importQueue.current = null;
      setImportMessage(`Импорт остановлен на «${file.name}»: ${error instanceof Error ? error.message : "файл повреждён или не распознан"}. Обработано файлов: ${batch.index} из ${batch.files.length}.`);
    }).finally(() => {
      importRunning.current = false;
      if (importQueue.current) setImportQueueStep((step) => step + 1);
    });
  }, [importQueueStep]);

  useEffect(() => {
    if (!importMessage) return;
    const timer = window.setTimeout(() => setImportMessage(""), 6000);
    return () => window.clearTimeout(timer);
  }, [importMessage]);

  useEffect(() => {
    let ignore = false;
    fetch("./data/builder-data.json")
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((payload) => {
        if (ignore) return;
        if (!Array.isArray(payload?.items)) throw new Error("Каталог правил повреждён");
        if (legacyBuild && build.stances.some((stance) => {
          if (!stance.formId) return false;
          const forms = payload.items.filter((item: LibraryItem) => item?.id === stance.formId && item.kind === "form");
          const skills = payload.items.filter((item: LibraryItem) => item?.kind === "skill" && item.formId === stance.formId);
          return forms.length !== 1 || skills.length !== 1 || typeof skills[0].id !== "string" || !skills[0].id.trim() || payload.items.filter((item: LibraryItem) => item?.id === skills[0].id).length !== 1;
        })) {
          throw new Error("В каталоге отсутствуют формы или навыки сохранённого героя");
        }
        setData(payload);
        setBuild((current) => normalizeBuild(payload, legacyBuild ? { ...current, skillIds: undefined } : current));
        setLegacyReady(true);
        setDataReady(true);
      })
      .catch((error) => {
        console.warn("Не удалось загрузить builder-data.json; работаем на встроенном наборе данных.", error);
        if (!ignore) { setCatalogFailed(true); setDataReady(true); }
      });
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    try {
      if (!protectedHeroes) window.localStorage.setItem(savedHeroesStorageKey, JSON.stringify(savedHeroes));
    } catch {
      // Local storage can be unavailable in hardened browser modes; the in-memory list still works for the session.
    }
  }, [savedHeroes]);

  useEffect(() => {
    try {
      window.localStorage.setItem(sceneStorageKey, JSON.stringify(sceneState));
    } catch {
      // Keep the live state even if local storage is unavailable.
    }
  }, [sceneState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(encounterPresetsStorageKey, JSON.stringify(encounterPresets));
    } catch {
      // Presets remain available in memory for the session.
    }
  }, [encounterPresets]);

  useEffect(() => {
    try {
      window.localStorage.setItem(enemyBuildStorageKey, JSON.stringify(enemyBuild));
    } catch {
      // Enemy state stays in memory for the session.
    }
  }, [enemyBuild]);

  useEffect(() => {
    try {
      window.localStorage.setItem(enemyRosterStorageKey, JSON.stringify(enemyRoster));
    } catch {
      // Roster stays in memory for the session.
    }
  }, [enemyRoster]);

  useEffect(() => {
    try {
      if (!protectedBuild && legacyReady) {
        window.localStorage.setItem(currentBuildStorageKey, JSON.stringify(build));
        if (activeSavedHeroId) window.localStorage.setItem(currentHeroIdentityKey, JSON.stringify({ id: activeSavedHeroId, updatedAt: build.updatedAt }));
        else window.localStorage.removeItem(currentHeroIdentityKey);
      }
    } catch {
      // The in-progress build stays in memory for the session.
    }
  }, [build, activeSavedHeroId, protectedBuild, legacyReady]);

  useEffect(() => {
    try {
      window.localStorage.setItem(heroRuntimeStorageKey, JSON.stringify(heroRuntime));
    } catch {
      // Play trackers stay in memory for the session.
    }
  }, [heroRuntime]);

  useEffect(() => {
    try {
      window.localStorage.setItem(partiesStorageKey, JSON.stringify(parties));
    } catch {
      // Parties stay in memory for the session.
    }
  }, [parties]);

  useEffect(() => {
    try {
      if (activePartyId) window.localStorage.setItem(activePartyStorageKey, activePartyId);
      else window.localStorage.removeItem(activePartyStorageKey);
    } catch {
      // Selection stays in memory for the session.
    }
  }, [activePartyId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(discordStorageKey, JSON.stringify(discordSettings));
    } catch {
      // Webhook settings stay in memory for the session.
    }
  }, [discordSettings]);

  // Медиатека живёт в IndexedDB (лимит localStorage ~5 МБ для картинок слишком мал);
  // при первом запуске старые картинки переносятся из localStorage автоматически.
  useEffect(() => {
    let ignore = false;
    loadMediaAssetsFromDb()
      .then((assets) => {
        if (!ignore) setMediaAssets(assets);
      })
      .catch((error) => console.warn("Не удалось открыть медиатеку (IndexedDB).", error));
    return () => {
      ignore = true;
    };
  }, []);

  const issues = useMemo(() => validateBuild(data, build), [data, build]);
  const chosenArchetypes = useMemo(() => archetypesForBuild(data, build), [data, build]);
  const standardSkillIds = useMemo(() => derivedSkillIds(data, build), [data, build]);
  const selectedSkills = useMemo(
    () => build.skillIds.map((id) => itemById(data, id)).filter(Boolean) as LibraryItem[],
    [build.skillIds, data],
  );
  const inspectedItem = useMemo(
    () =>
      itemById(data, inspectedItemId) ??
      chosenArchetypes[0] ??
      itemById(data, build.stances[0]?.formId) ??
      itemById(data, build.stances[0]?.styleId),
    [build.stances, chosenArchetypes, data, inspectedItemId],
  );
  const inspectedOwner = inspectedItem && (inspectedItem.kind === "form" || inspectedItem.kind === "style")
    ? build.stances.find((stance) => (inspectedItem.kind === "form" ? stance.formId : stance.styleId) === inspectedItem.id)
    : undefined;
  const activeReferenceSection = useMemo(() => {
    const sections = data.referenceSections ?? [];
    return sections.find((section) => section.id === activeReferenceSectionId) ?? sections[0];
  }, [activeReferenceSectionId, data.referenceSections]);
  // При выборе раздела справочника (кнопкой «Разделы книги» или ссылкой с главной)
  // прокручиваем читалку в зону видимости — иначе на ПК её прячет высокая «Памятка за столом».
  useEffect(() => {
    if (activeMode !== "reference") return;
    if (!activeReferenceSectionId) return;
    referenceReaderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [activeMode, activeReferenceSectionId]);
  const enemyAdvancementSection = useMemo(
    () => (data.referenceSections ?? []).find((section) => section.id === "enemy-advancement"),
    [data.referenceSections],
  );
  const battleParameterSection = useMemo(
    () => (data.referenceSections ?? []).find((section) => section.id === "battle-parameters"),
    [data.referenceSections],
  );
  const villainSection = useMemo(
    () => (data.referenceSections ?? []).find((section) => section.id === "villain-archetypes"),
    [data.referenceSections],
  );
  const superMoveSection = useMemo(
    () => (data.referenceSections ?? []).find((section) => section.id === "super-moves"),
    [data.referenceSections],
  );

  const currentEnemyResolved = useMemo(
    () => resolveEnemyBuild(enemyBuild, enemyAdvancementSection, villainSection, superMoveSection),
    [enemyBuild, enemyAdvancementSection, superMoveSection, villainSection],
  );
  const enemyRosterResolved = useMemo(
    () => enemyRoster.map((enemy) => resolveEnemyBuild(enemy, enemyAdvancementSection, villainSection, superMoveSection)),
    [enemyAdvancementSection, enemyRoster, superMoveSection, villainSection],
  );

  const visibleItems = useMemo(() => {
    let source = itemsByKind(data, activeKind);
    if (activeKind === "style" && build.creationPath !== "vortex") {
      const allowedFamilies = new Set(chosenArchetypes.map((item) => item.nameRu));
      source = source.filter((item) => item.family && allowedFamilies.has(item.family));
    }
    const needle = query.trim().toLowerCase();
    if (!needle) return source;
    return source.filter((item) =>
      [item.nameRu, item.nameEn, item.family, item.actionDice, item.purpleDice, item.rules.summary, ...(item.roles ?? []), ...(item.rules.tags ?? [])]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle)),
    );
  }, [activeKind, build.archetypeIds, build.creationPath, chosenArchetypes, data, query]);

  function patchBuild(patch: Partial<CharacterBuild>) {
    setBuild((current) => ({ ...current, ...patch, updatedAt: new Date().toISOString() }));
  }

  function upsertSavedHeroFromBuild(heroBuild: CharacterBuild, existingId?: string) {
    const id = existingId ?? makeId("hero");
    const updatedAt = new Date().toISOString();
    const record: SavedHero = {
      id,
      name: heroBuild.characterName.trim() || "Безымянный герой",
      playerName: heroBuild.playerName.trim(),
      updatedAt,
      build: { ...heroBuild, updatedAt },
    };
    const isNewRecord = !savedHeroes.some((hero) => hero.id === id);
    if (isNewRecord && savedHeroes.length >= 24) throw new Error("Картотека заполнена: сохранение отменено, существующие герои не изменены.");
    const evictedName = undefined;
    setSavedHeroes((current) => [record, ...current.filter((hero) => hero.id !== id)].slice(0, 24));
    setActiveSavedHeroId(id);
    return { record, evictedName };
  }

  function hasUnsavedHeroChanges() {
    const saved = savedHeroes.find((hero) => hero.id === activeSavedHeroId);
    const comparable = (value: CharacterBuild) => {
      const { updatedAt: _updatedAt, ...content } = { ...normalizeBuild(data, value), skillIds: value.skillIds };
      return JSON.stringify(content);
    };
    return comparable(build) !== comparable(saved?.build ?? emptyBuild());
  }

  function confirmReplaceCurrentHero() {
    return !hasUnsavedHeroChanges() || window.confirm("В текущем герое есть несохранённые изменения. Они будут потеряны. Продолжить?");
  }

  function newHero() {
    if (!confirmReplaceCurrentHero()) return;
    setPendingSkillId(undefined);
    setBuild(emptyBuild());
    setActiveSavedHeroId(undefined);
    setActiveStep("path");
    setHeroSection("builder");
    setImportMessage("Создан новый герой.");
  }

  function saveCurrentHero(asNew = false) {
    let saved: ReturnType<typeof upsertSavedHeroFromBuild>;
    try { saved = upsertSavedHeroFromBuild(build, asNew ? undefined : activeSavedHeroId); } catch (error) { setImportMessage(error instanceof Error ? error.message : "Сохранение отменено."); return; }
    const { record, evictedName } = saved;
    setImportMessage(
      evictedName
        ? `Сохранено: ${record.name}. Достигнут лимит в 24 сохранения — удалено самое старое: ${evictedName}.`
        : `Сохранено: ${record.name}`,
    );
  }

  function legacySkillsAvailable(value: unknown): boolean {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const hero = value as Partial<CharacterBuild>;
    if (hero.skillIds !== undefined) return true;
    if (!dataReady || catalogFailed) return false;
    return (hero.stances ?? []).every((stance) => {
      if (!stance.formId) return true;
      const forms = data.items.filter((item) => item?.id === stance.formId && item.kind === "form");
      const skills = data.items.filter((item) => item?.kind === "skill" && item.formId === stance.formId);
      return forms.length === 1 && skills.length === 1 && typeof skills[0].id === "string" && !!skills[0].id.trim() && data.items.filter((item) => item?.id === skills[0].id).length === 1;
    });
  }

  function loadSavedHero(hero: SavedHero) {
    const reason = unsupportedBuildReason(hero.build);
    if (reason) { setImportMessage(`${reason}. Сохранение не изменено.`); return; }
    if (!legacySkillsAvailable(hero.build)) { setImportMessage("Для старого героя нужен полный каталог правил. Дождитесь загрузки или обновите страницу."); return; }
    if (!confirmReplaceCurrentHero()) return;
    setPendingSkillId(undefined);
    setBuild(normalizeBuild(data, hero.build));
    setActiveSavedHeroId(hero.id);
    setHeroSection("builder");
    setImportMessage(`Загружено: ${hero.name}`);
  }

  function openSavedHeroBuilder(hero: SavedHero) {
    loadSavedHero(hero);
    setActiveMode("heroes");
  }

  function openSavedHeroSheet(hero: SavedHero) {
    const reason = unsupportedBuildReason(hero.build);
    if (reason) { setImportMessage(`${reason}. Сохранение не изменено.`); return; }
    if (!legacySkillsAvailable(hero.build)) { setImportMessage("Для старого героя нужен полный каталог правил. Дождитесь загрузки или обновите страницу."); return; }
    if (!confirmReplaceCurrentHero()) return;
    setPendingSkillId(undefined);
    setBuild(normalizeBuild(data, hero.build));
    setActiveSavedHeroId(hero.id);
    setHeroSection("sheet");
    setActiveMode("heroes");
    setImportMessage(`Лист открыт: ${hero.name}`);
  }

  function deleteSavedHero(id: string) {
    const hero = savedHeroes.find((record) => record.id === id);
    if (!window.confirm(`Удалить сохранение «${hero?.name ?? "герой"}»? Отменить будет нельзя.`)) return;
    setSavedHeroes((current) => current.filter((record) => record.id !== id));
    if (activeSavedHeroId === id) setActiveSavedHeroId(undefined);
  }

  function patchHeroRuntime(patch: Partial<HeroRuntime>) {
    setHeroRuntime((current) => {
      const hpMax = Math.max(1, Number(patch.hpMax ?? current.hpMax) || 6);
      const hpCurrent = Math.min(hpMax, Math.max(0, Number(patch.hpCurrent ?? current.hpCurrent) || 0));
      return {
        ...current,
        ...patch,
        hpMax,
        hpCurrent,
        shield: Math.max(0, Number(patch.shield ?? current.shield) || 0),
        armorSpent: Boolean(patch.armorSpent ?? current.armorSpent),
        tokens: { ...emptyEnemyTokens, ...(patch.tokens ?? current.tokens) },
      };
    });
  }

  function adjustHeroToken(tokenId: string, delta: number) {
    setHeroRuntime((current) => ({
      ...current,
      tokens: { ...current.tokens, [tokenId]: clampCount((current.tokens?.[tokenId] ?? 0) + delta) },
    }));
  }

  function resetHeroRuntime() {
    setHeroRuntime(emptyHeroRuntime());
  }

  function patchEnemy(patch: Partial<EnemyBuild>) {
    setEnemyBuild((current) => normalizeEnemyBuild({ ...current, ...patch, updatedAt: new Date().toISOString() }));
  }

  function adjustEnemyToken(tokenId: string, delta: number) {
    setEnemyBuild((current) =>
      normalizeEnemyBuild({
        ...current,
        tokens: { ...current.tokens, [tokenId]: clampCount((current.tokens?.[tokenId] ?? 0) + delta) },
        updatedAt: new Date().toISOString(),
      }),
    );
  }

  function resetEnemyCombat() {
    setEnemyBuild((current) =>
      normalizeEnemyBuild({
        ...current,
        hpCurrent: current.hpMax,
        shield: 0,
        armorSpent: false,
        tokens: { ...emptyEnemyTokens },
        updatedAt: new Date().toISOString(),
      }),
    );
  }

  function patchSceneState(patch: Partial<SceneState>) {
    setSceneState((current) => ({ ...current, ...patch }));
  }

  function applySceneScale(scaleId: EnemyScaleId) {
    const scale = scaleById(scaleId);
    setSceneState((current) => ({ ...current, scaleId }));
    setEnemyBuild((current) => normalizeEnemyBuild({ ...current, scaleId, hpMax: scale.hp, hpCurrent: scale.hp, updatedAt: new Date().toISOString() }));
  }

  function clearSceneRoster() {
    if (enemyRoster.length > 0 && !window.confirm(`Убрать из сцены все записи (${enemyRoster.length})?`)) return;
    setEnemyRoster([]);
    setImportMessage("Сцена очищена.");
  }

  function saveEncounterPreset() {
    const updatedAt = new Date().toISOString();
    const preset: EncounterPreset = {
      id: makeId("scene"),
      name: sceneState.name.trim() || "Безымянная сцена",
      updatedAt,
      scene: { ...sceneState },
      roster: enemyRoster.map((enemy) => normalizeEnemyBuild(enemy)),
    };
    setEncounterPresets((current) => {
      const next = [preset, ...current];
      return next.slice(0, 18);
    });
    setImportMessage(
      encounterPresets.length >= 18
        ? `Пресет сохранен: ${preset.name}. Достигнут лимит в 18 пресетов — самый старый удалён.`
        : `Пресет сохранен: ${preset.name}`,
    );
  }

  function loadEncounterPreset(preset: EncounterPreset) {
    setSceneState({ ...emptySceneState(), ...preset.scene });
    setEnemyRoster(preset.roster.map((enemy) => normalizeEnemyBuild(enemy)));
    setWorkshopSection("scene");
    setImportMessage(`Пресет загружен: ${preset.name}`);
  }

  function deleteEncounterPreset(id: string) {
    const preset = encounterPresets.find((record) => record.id === id);
    if (!window.confirm(`Удалить пресет «${preset?.name ?? "сцена"}»? Отменить будет нельзя.`)) return;
    setEncounterPresets((current) => current.filter((record) => record.id !== id));
  }

  function addEnemyToRoster() {
    const entry = normalizeEnemyBuild({ ...enemyBuild, scaleId: sceneState.scaleId, updatedAt: new Date().toISOString() });
    // Редактор связан с записью сцены по id: повторное «В сцену» обновляет её, а не плодит дубли.
    if (enemyRoster.some((enemy) => enemy.id === entry.id)) {
      setEnemyRoster((current) => current.map((enemy) => (enemy.id === entry.id ? entry : enemy)));
      setImportMessage(`Обновлено в сцене: ${entry.name}`);
      return;
    }
    if (enemyRoster.length >= 12) {
      setImportMessage("В сцене уже 12 записей — удалите лишние, прежде чем добавлять новые.");
      return;
    }
    setEnemyRoster((current) => [entry, ...current]);
    setImportMessage(`Добавлено в сцену: ${entry.name}`);
  }

  function loadEnemyFromRoster(enemy: EnemyBuild) {
    // id сохраняется — «В сцену» после правок обновит эту же запись.
    setEnemyBuild(normalizeEnemyBuild({ ...enemy, updatedAt: new Date().toISOString() }));
    setWorkshopSection("enemy");
    setImportMessage(`В редакторе: ${enemy.name}`);
  }

  function startNewEnemy() {
    setEnemyBuild(emptyEnemyBuild());
    setImportMessage("Редактор очищен — собирайте нового врага.");
  }

  // Загрузка готового врага из книги: форму/стиль сопоставляем по имени с библиотекой,
  // полный блок правил кладём в заметки, вид/имя/броню берём из ростера.
  function loadRosterEnemy(entry: NonNullable<BuilderData["enemyRoster"]>[number]) {
    const form = data.items.find((item) => item.kind === "form" && item.nameRu === entry.formName);
    const style = data.items.find((item) => item.kind === "style" && item.nameRu === entry.styleName);
    const hasArmor = entry.body.some((line) => line.includes("У вас есть броня"));
    const notesLines = [
      entry.stanceName ? `Стойка ${entry.stanceName} (${entry.styleName} · ${entry.formName})` : "",
      entry.dice ? `Дальность: ${entry.range} · Кости: ${entry.dice}` : "",
      ...entry.body,
    ].filter(Boolean);
    setEnemyBuild((current) =>
      normalizeEnemyBuild({
        ...current,
        rosterId: entry.id,
        name: entry.name,
        kind: entry.kind,
        count: entry.count,
        formId: form?.id,
        styleId: style?.id,
        armorState: hasArmor ? "ready" : "none",
        notes: notesLines.join("\n"),
        updatedAt: new Date().toISOString(),
      }),
    );
    setWorkshopSection("enemy");
    setImportMessage(`Готовый враг загружен: ${entry.name}. Кости и правила — в заметках.`);
  }

  function removeEnemyFromRoster(id: string) {
    setEnemyRoster((current) => current.filter((enemy) => enemy.id !== id));
  }

  async function copyEnemyText() {
    try {
      await navigator.clipboard.writeText(enemyPlainText(currentEnemyResolved));
      setImportMessage("Враг скопирован в буфер обмена.");
    } catch {
      // Clipboard API требует безопасный контекст (https/localhost); на LAN-адресе его нет.
      setImportMessage("Буфер обмена недоступен в этом браузере; используйте экспорт JSON.");
    }
  }

  function exportEnemyJson() {
    const payload = {
      type: "panic-at-the-dojo.enemy-build",
      schemaVersion: enemyBuild.schemaVersion,
      exportedAt: new Date().toISOString(),
      build: enemyBuild,
      resolved: currentEnemyResolved,
    };
    downloadText(`${safeFileName(enemyBuild.name)}.dojo-enemy.json`, JSON.stringify(payload, null, 2));
  }

  function exportEncounterJson() {
    const payload = {
      type: "panic-at-the-dojo.encounter",
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      scene: sceneState,
      current: enemyBuild,
      roster: enemyRoster,
      resolved: {
        current: currentEnemyResolved,
        roster: enemyRosterResolved,
      },
    };
    downloadText(`panic-dojo-encounter.json`, JSON.stringify(payload, null, 2));
  }

  // --- Пачки игроков -------------------------------------------------------

  function createParty() {
    const record = normalizeParty({ name: `Пачка ${parties.length + 1}` });
    setParties((current) => [record, ...current]);
    setActivePartyId(record.id);
    setImportMessage(`Создана пачка: ${record.name}. Добавляйте героев кнопкой «В пачку».`);
  }

  function patchParty(id: string, patch: Partial<Party>) {
    setParties((current) => current.map((party) => (party.id === id ? { ...party, ...patch, updatedAt: new Date().toISOString() } : party)));
  }

  function deleteParty(id: string) {
    const party = parties.find((record) => record.id === id);
    if (!window.confirm(`Удалить пачку «${party?.name ?? "без названия"}»? Сами герои останутся в картотеке.`)) return;
    setParties((current) => current.filter((record) => record.id !== id));
    if (activePartyId === id) setActivePartyId(undefined);
  }

  function toggleHeroInParty(heroId: string) {
    if (!activePartyId) return;
    setParties((current) =>
      current.map((party) =>
        party.id === activePartyId
          ? {
              ...party,
              heroIds: party.heroIds.includes(heroId) ? party.heroIds.filter((id) => id !== heroId) : [...party.heroIds, heroId],
              updatedAt: new Date().toISOString(),
            }
          : party,
      ),
    );
  }

  function exportPartyJson(party: Party) {
    // В файл кладём и сами билды участников: пачку можно принести на другое
    // устройство, и герои приедут вместе с ней.
    const members = party.heroIds.map((id) => savedHeroes.find((hero) => hero.id === id)).filter(Boolean) as SavedHero[];
    const payload = {
      type: "panic-at-the-dojo.party",
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      party,
      heroes: members,
    };
    downloadText(`${safeFileName(party.name || "пачка")}.dojo-party.json`, JSON.stringify(payload, null, 2));
  }

  // --- Discord --------------------------------------------------------------

  const discordReady = isValidWebhookUrl(discordSettings.webhookUrl);

  function patchDiscordSettings(patch: Partial<DiscordSettings>) {
    setDiscordSettings((current) => ({ ...current, ...patch }));
  }

  async function sendToDiscord(embed: DiscordEmbed, successMessage: string) {
    try {
      await sendDiscordEmbed(discordSettings, embed);
      setImportMessage(successMessage);
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : "Не удалось отправить сообщение в Discord.");
    }
  }

  function sendDiscordTest() {
    void sendToDiscord(
      {
        title: "Проверка связи",
        description: "Вебхук настроен: компаньон «Паника в Додзе» может отправлять сюда героев, врагов и сцены.",
        color: 0xc53d2f,
        fields: [],
        footer: { text: "Паника в Додзе — цифровой компаньон" },
      },
      "Тестовое сообщение отправлено в Discord.",
    );
  }

  function sendHeroToDiscord() {
    void sendToDiscord(heroEmbed(data, build), `Герой отправлен в Discord: ${build.characterName.trim() || "Безымянный герой"}`);
  }

  function sendEnemyToDiscord() {
    void sendToDiscord(enemyEmbed(currentEnemyResolved), `Враг отправлен в Discord: ${enemyBuild.name}`);
  }

  function sendSceneToDiscord() {
    void sendToDiscord(sceneEmbed(sceneState, enemyRosterResolved, battleParameterSection), `Сцена отправлена в Discord: ${sceneState.name || "Сцена"}`);
  }

  function sendPartyToDiscord(party: Party) {
    void sendToDiscord(partyEmbed(data, party, savedHeroes), `Пачка отправлена в Discord: ${party.name || "без названия"}`);
  }

  // --- Облако ---------------------------------------------------------------

  const portableStateRef = useRef({ build, savedHeroes, parties, encounterPresets, sceneState, enemyRoster, enemyBuild });
  portableStateRef.current = { build, savedHeroes, parties, encounterPresets, sceneState, enemyRoster, enemyBuild };
  function portableStateChanged(before: typeof portableStateRef.current) {
    return (Object.keys(before) as Array<keyof typeof before>).some((key) => before[key] !== portableStateRef.current[key]);
  }

  function setCloudConfig(config?: CloudConfig) {
    saveCloudConfig(config);
    setCloudConfigState(config);
    if (!config) setCloudUserEmail(undefined);
  }

  function buildCloudSnapshot(): CloudSnapshot {
    return {
      schemaVersion: 1,
      savedAt: new Date().toISOString(),
      savedHeroes,
      parties,
      encounterPresets,
      scene: sceneState,
      enemyRoster,
      enemyBuild,
      currentBuild: build,
    };
  }

  async function pushToCloud() {
    if (protectedBuild) { setImportMessage("Облачное сохранение отключено: скачайте исходные данные защищённого героя."); return; }
    if (!cloudConfig) return;
    setCloudBusy(true);
    try {
      await pushSnapshot(cloudConfig, buildCloudSnapshot());
      setImportMessage("Прогресс сохранён в облако.");
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : "Не удалось сохранить в облако.");
    } finally {
      setCloudBusy(false);
    }
  }

  async function pullFromCloud() {
    if (!cloudConfig) return;
    if (!window.confirm("Загрузить копию из облака? Локальные герои, пачки и сцены будут заменены облачными.")) return;
    const before = portableStateRef.current;
    setCloudBusy(true);
    try {
      const snapshot = await pullSnapshot(cloudConfig);
      if (portableStateChanged(before)) throw new Error("Данные изменились во время загрузки. Облачная копия не применена; повторите попытку.");
      if (!snapshot) {
        setImportMessage("В облаке пока нет сохранённой копии — сначала нажмите «В облако».");
        return;
      }
      const cloudHeroes: unknown = snapshot.savedHeroes;
      if (!Array.isArray(cloudHeroes) || cloudHeroes.length > 24 || cloudHeroes.some((hero) => !hero || typeof hero !== "object" || typeof hero.id !== "string" || !hero.build) || new Set(cloudHeroes.map((hero) => hero.id)).size !== cloudHeroes.length) {
        throw new Error("Картотека облачной копии имеет неподдерживаемый формат. Локальные данные не изменены.");
      }
      const heroInputs = [snapshot.currentBuild, ...cloudHeroes.map((hero) => hero.build)].filter(Boolean);
      const unsupported = heroInputs.map(unsupportedBuildReason).find(Boolean);
      if (unsupported) throw new Error(`${unsupported}. Облачная копия не загружена; локальные данные не изменены.`);
      const nextParties = Array.isArray(snapshot.parties) ? snapshot.parties.map(normalizeParty) : [];
      const nextPresets = Array.isArray(snapshot.encounterPresets) ? snapshot.encounterPresets : [];
      const nextScene = { ...emptySceneState(), ...(snapshot.scene ?? {}) };
      const nextRoster = Array.isArray(snapshot.enemyRoster) ? snapshot.enemyRoster.map(normalizeEnemyBuild) : [];
      const nextEnemy = snapshot.enemyBuild ? normalizeEnemyBuild(snapshot.enemyBuild) : undefined;
      const nextBuild = snapshot.currentBuild ? normalizeBuild(data, snapshot.currentBuild) : undefined;
      const objectWithKeys = (value: unknown, allowed: string[]) => !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every((key) => allowed.includes(key));
      const unchanged = (before: unknown, after: unknown): boolean => {
        if (Array.isArray(before)) return Array.isArray(after) && before.length === after.length && before.every((v, i) => unchanged(v, after[i]));
        if (before && typeof before === "object") return !!after && typeof after === "object" && Object.entries(before).every(([key, value]) => unchanged(value, (after as Record<string, unknown>)[key]));
        return before === after;
      };
      const sceneKeys = Object.keys(emptySceneState());
      const enemyKeys = ["schemaVersion", "id", "name", "level", "kind", "scaleId", "villainId", "superMoveId", "rosterId", "formId", "styleId", "count", "hpMax", "hpCurrent", "shield", "armorSpent", "armorState", "tokens", "notes", "updatedAt"];
      const validEnemy = (value: unknown) => {
        if (!objectWithKeys(value, enemyKeys)) return false;
        const enemy = value as EnemyBuild;
        return enemy.schemaVersion === 1 && typeof enemy.id === "string" && typeof enemy.name === "string" && ["stooge", "warrior", "boss"].includes(enemy.kind) && (enemy.armorState === undefined || ["none", "ready", "spent"].includes(enemy.armorState)) && [enemy.level, enemy.count, enemy.hpMax, enemy.hpCurrent, enemy.shield].every((n) => typeof n === "number" && Number.isFinite(n)) && typeof enemy.notes === "string" && typeof enemy.updatedAt === "string" && typeof enemy.armorSpent === "boolean" && objectWithKeys(enemy.tokens, Object.keys(emptyEnemyTokens)) && Object.values(enemy.tokens).every((n) => typeof n === "number" && Number.isFinite(n)) && unchanged(value, normalizeEnemyBuild(enemy));
      };
      const validScene = (value: unknown) => objectWithKeys(value, sceneKeys) && sceneKeys.every((key) => Object.prototype.hasOwnProperty.call(value, key)) && Object.entries(value as Record<string, unknown>).every(([key, field]) => key === "arenaParameterIds" || key === "tiltedParameterIds" ? Array.isArray(field) && field.every((v) => typeof v === "string") : typeof field === "string") && enemyScales.some((scale) => scale.id === (value as SceneState).scaleId) && unchanged(value, { ...emptySceneState(), ...(value as SceneState) });
      const validParty = (value: unknown) => objectWithKeys(value, ["id", "name", "notes", "heroIds", "updatedAt"]) && unchanged(value, normalizeParty(value as Party)) && typeof (value as Party).id === "string" && typeof (value as Party).name === "string" && typeof (value as Party).notes === "string" && typeof (value as Party).updatedAt === "string" && Array.isArray((value as Party).heroIds) && (value as Party).heroIds.every((id) => typeof id === "string");
      const validPreset = (value: EncounterPreset) => objectWithKeys(value, ["id", "name", "updatedAt", "scene", "roster"]) && typeof value.id === "string" && typeof value.name === "string" && typeof value.updatedAt === "string" && validScene(value.scene) && Array.isArray(value.roster) && value.roster.every(validEnemy);
      if (snapshot.schemaVersion !== 1 || typeof snapshot.savedAt !== "string" || !Number.isFinite(Date.parse(snapshot.savedAt)) || !cloudHeroes.every((hero) => objectWithKeys(hero, ["id", "name", "playerName", "updatedAt", "build"]) && typeof hero.name === "string" && typeof hero.playerName === "string" && typeof hero.updatedAt === "string" && unchanged(hero.build, normalizeBuild(data, hero.build))) || !Array.isArray(snapshot.parties) || !snapshot.parties.every(validParty) || !Array.isArray(snapshot.encounterPresets) || !snapshot.encounterPresets.every(validPreset) || !validScene(snapshot.scene) || !Array.isArray(snapshot.enemyRoster) || !snapshot.enemyRoster.every(validEnemy) || !validEnemy(snapshot.enemyBuild) || !snapshot.currentBuild || !unchanged(snapshot.currentBuild, nextBuild) || !objectWithKeys(snapshot, ["schemaVersion", "savedAt", "savedHeroes", "parties", "encounterPresets", "scene", "enemyRoster", "enemyBuild", "currentBuild"])) {
        throw new Error("Облачная копия содержит неподдерживаемые данные; загрузка отменена без изменений.");
      }
      const savedAt = new Date(snapshot.savedAt).toLocaleString();
      setSavedHeroes(cloudHeroes);
      setParties(nextParties);
      setEncounterPresets(nextPresets);
      setSceneState(nextScene);
      setEnemyRoster(nextRoster);
      if (nextEnemy) setEnemyBuild(nextEnemy);
      if (nextBuild) {
        setPendingSkillId(undefined);
        setBuild(nextBuild);
      }
      setActiveSavedHeroId(undefined);
      setActivePartyId(undefined);
      setImportMessage(`Прогресс загружен из облака (копия от ${savedAt}).`);
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : "Не удалось загрузить из облака.");
    } finally {
      setCloudBusy(false);
    }
  }

  function setMode(mode: AppMode) {
    setActiveMode(mode);
    if (mode === "workshop") {
      setActiveReferenceSectionId("enemy-advancement");
    }
  }

  function goToBuilderStep(step: StepId) {
    setActiveStep(step);
    window.scrollTo({ top: 0, behavior: "auto" });
    if (step === "archetypes") setActiveKind("archetype");
    if (step === "stances" || step === "forms") setActiveKind("form");
    if (step === "styles") setActiveKind("style");
    if (step === "forms" || step === "styles") {
      const firstEmpty = build.stances.find((slot) => step === "forms" ? !slot.formId : !slot.styleId);
      if (firstEmpty) setActiveStanceId(firstEmpty.id);
    }
    if (step === "stat") setActiveKind("stat");
    if (step === "skills") setActiveKind("skill");
  }

  function setCreationPath(path: CreationPath) {
    const limit = creationPathLimit(path);
    if (build.creationPath !== path) {
      const styleFamilies = new Set(build.stances.map((stance) => itemById(data, stance.styleId)?.family).filter(Boolean));
      const vortexArchetypeIds = new Set(data.items.filter((item) => item.kind === "archetype" && styleFamilies.has(item.nameRu)).map((item) => item.id));
      const losesArchetypes = path === "vortex"
        ? build.archetypeIds.some((id) => !vortexArchetypeIds.has(id))
        : build.archetypeIds.length > limit;
      if (losesArchetypes && !window.confirm(`При смене типа список архетипных способностей изменится. Формы и стили сохранятся; их совместимость нужно будет проверить. Продолжить?`)) return;
    }
    setBuild((current) => {
      const fromStyles = [...new Set(current.stances.map((stance) => itemById(data, stance.styleId)?.family).filter(Boolean))]
        .map((family) => data.items.find((item) => item.kind === "archetype" && item.nameRu === family)?.id)
        .filter((id): id is string => Boolean(id));
      const archetypeIds = path === "vortex" ? fromStyles : current.archetypeIds.slice(0, limit);
      return {
        ...current,
        creationPath: path,
        archetypeIds,
        archetypeId: archetypeIds[0],
        updatedAt: new Date().toISOString(),
      };
    });
    if (path === "vortex") {
      setActiveKind("style");
      setActiveStanceId((build.stances.find((stance) => !stance.styleId) ?? build.stances[0]).id);
      setActiveStep("styles");
    } else {
      setActiveKind("archetype");
      setActiveStep("archetypes");
    }
  }

  function toggleArchetype(item: LibraryItem) {
    const limit = creationPathLimit(build.creationPath);
    if (limit > 1 && !build.archetypeIds.includes(item.id) && build.archetypeIds.length >= limit) {
      setImportMessage(`Уже выбрано ${limit} архетипа. Сначала уберите один из выбранных.`);
      return;
    }
    setBuild((current) => {
      const archetypeIds = current.archetypeIds.includes(item.id)
        ? current.archetypeIds.filter((id) => id !== item.id)
        : limit === 1
          ? [item.id]
          : [...current.archetypeIds, item.id];
      return {
        ...current,
        archetypeIds,
        archetypeId: archetypeIds[0],
        updatedAt: new Date().toISOString(),
      };
    });
  }

  function syncSkillsForStances(stances: CharacterBuild["stances"]) {
    const ids = stances.map((stance) => formSkillForForm(data, stance.formId)?.id).filter(Boolean) as string[];
    return [...new Set(ids)];
  }

  function setStanceValue(stanceId: string, patch: Partial<CharacterBuild["stances"][number]>) {
    setBuild((current) => {
      const stances = current.stances.map((stance) => (stance.id === stanceId ? { ...stance, ...patch } : stance));
      const formChanged = Object.prototype.hasOwnProperty.call(patch, "formId");
      const styleChanged = Object.prototype.hasOwnProperty.call(patch, "styleId");
      const nextFormSkills = formChanged ? skillsAfterFormChange(data, current, stances) : current.skillIds;
      const vortexArchetypes = current.creationPath === "vortex" && styleChanged
        ? [...new Set(stances.map((stance) => itemById(data, stance.styleId)?.family).filter(Boolean))]
            .map((family) => data.items.find((item) => item.kind === "archetype" && item.nameRu === family)?.id)
            .filter((id): id is string => Boolean(id))
        : current.archetypeIds;
      return {
        ...current,
        updatedAt: new Date().toISOString(),
        stances,
        archetypeIds: vortexArchetypes,
        archetypeId: vortexArchetypes[0],
        skillIds: nextFormSkills,
      };
    });
  }

  function toggleSkill(item: LibraryItem) {
    if (!build.skillIds.includes(item.id) && build.skillIds.length >= 3) {
      setPendingSkillId(item.id);
      return;
    }
    setPendingSkillId(undefined);
    setBuild((current) => {
      const exists = current.skillIds.includes(item.id);
      const next = exists ? current.skillIds.filter((id) => id !== item.id) : [...current.skillIds, item.id];
      return { ...current, skillIds: next, updatedAt: new Date().toISOString() };
    });
  }

  function replaceSkill(previousId: string) {
    if (!pendingSkillId) return;
    setBuild((current) => ({ ...current, skillIds: current.skillIds.map((id) => id === previousId ? pendingSkillId : id), updatedAt: new Date().toISOString() }));
    setPendingSkillId(undefined);
  }

  function addItemToBuild(item: LibraryItem) {
    setInspectedItemId(item.id);
    if (activeMode !== "heroes") return;
    if (item.kind === "archetype") {
      setActiveStep("archetypes");
      toggleArchetype(item);
      return;
    }
    if (item.kind === "stat") {
      patchBuild({ statId: item.id });
      setActiveStep("stat");
      return;
    }
    if (item.kind === "skill") {
      setActiveStep("skills");
      toggleSkill(item);
      return;
    }
    if (item.kind === "form") {
      setActiveStep(build.creationPath === "vortex" ? "forms" : "stances");
      const existing = build.stances.find((stance) => stance.formId === item.id);
      const target = existing ?? build.stances.find((stance) => stance.id === activeStanceId);
      const derived = syncSkillsForStances(build.stances);
      const replacement = build.skillIds.find((id) => !derived.includes(id));
      const replaced = replacement && derived.find((id) => !build.skillIds.includes(id));
      if (target?.formId && formSkillForForm(data, target.formId)?.id === replaced && !window.confirm("У этой формы был заменён навык. При изменении формы замена сбросится. Продолжить?")) return;
      if (existing) { setStanceValue(existing.id, { formId: undefined }); setActiveStanceId(existing.id); setActiveKind("form"); return; }
      if (replacement && formSkillForForm(data, item.id)?.id === replacement) setImportMessage("Выбранная форма даёт ваш заменённый навык. Прежний навык формы восстановлен; замену можно выбрать заново.");
      setStanceValue(activeStanceId, { formId: item.id });
      return;
    }
    if (item.kind === "style") {
      setActiveStep(build.creationPath === "vortex" ? "styles" : "stances");
      const existing = build.stances.find((stance) => stance.styleId === item.id);
      if (existing) { setStanceValue(existing.id, { styleId: undefined }); setActiveStanceId(existing.id); setActiveKind("style"); return; }
      setStanceValue(activeStanceId, { styleId: item.id });
    }
  }

  function isItemSelected(item: LibraryItem): boolean {
    if (activeMode === "reference") return inspectedItemId === item.id;
    if (item.kind === "archetype") return build.archetypeIds.includes(item.id);
    if (item.kind === "stat") return build.statId === item.id;
    if (item.kind === "skill") return build.skillIds.includes(item.id);
    if (item.kind === "form") return build.stances.some((stance) => stance.formId === item.id);
    if (item.kind === "style") return build.stances.some((stance) => stance.styleId === item.id);
    return false;
  }

  function importJsonPayload(payload: unknown, sourceName = "файл") {
    const record = payload as { type?: string; build?: unknown; scene?: SceneState; roster?: EnemyBuild[]; current?: EnemyBuild; party?: Party; heroes?: SavedHero[] };
    if (record.type?.includes("party") && record.party) {
      const unsupported = (record.heroes ?? []).map((hero) => unsupportedBuildReason(hero.build)).find(Boolean);
      if (unsupported) throw new Error(`${unsupported}. Пачка не импортирована.`);
      const incomingIds = new Set((record.heroes ?? []).map((hero) => hero.id));
      if (savedHeroes.filter((hero) => !incomingIds.has(hero.id)).length + incomingIds.size > 24) throw new Error("В картотеке недостаточно места; импорт отменён без изменений.");
      if ((record.heroes ?? []).some((hero) => savedHeroes.some((old) => old.id === hero.id))) throw new Error("Герой с таким идентификатором уже есть в картотеке; импорт отменён без изменений.");
      if (incomingIds.size !== (record.heroes ?? []).length) throw new Error("В файле повторяются идентификаторы героев; импорт отменён.");
      const party = normalizeParty(record.party);
      const incomingHeroes = (record.heroes ?? []).filter((hero) => hero && typeof hero.id === "string" && hero.build);
      // Герои из файла подселяются в картотеку без дублей (совпадение по id = обновление).
      setSavedHeroes((current) => {
        const merged = [...incomingHeroes, ...current.filter((hero) => !incomingHeroes.some((incoming) => incoming.id === hero.id))];
        return merged.slice(0, 24);
      });
      setParties((current) => [party, ...current.filter((item) => item.id !== party.id)]);
      setActivePartyId(party.id);
      setActiveMode("workshop");
      setWorkshopSection("heroes");
      setImportMessage(`Импортирована пачка: ${party.name || sourceName} (${incomingHeroes.length} героев).`);
      return true;
    }
    if (record.type?.includes("character") || (record.build && Array.isArray((record.build as CharacterBuild).stances))) {
      const rawBuild = record.build ?? payload;
      const unsupported = unsupportedBuildReason(rawBuild);
      if (unsupported) throw new Error(`${unsupported}. Герой не импортирован, исходный файл не изменён.`);
      if (!legacySkillsAvailable(rawBuild)) throw new Error("Для старого героя нужен полный каталог правил. Импорт отменён.");
      if (!confirmReplaceCurrentHero()) return false;
      const imported = normalizeBuild(data, rawBuild as Partial<CharacterBuild>);
      const { record: saved, evictedName } = upsertSavedHeroFromBuild(imported);
      setPendingSkillId(undefined);
      setBuild(saved.build);
      setActiveMode("heroes");
      setHeroSection("builder");
      setImportMessage(
        evictedName
          ? `Импортирован и сохранён герой: ${saved.name}. Лимит 24 — удалено самое старое: ${evictedName}.`
          : `Импортирован и сохранён герой: ${saved.name}`,
      );
      return true;
    }
    if (record.type?.includes("enemy") && record.build) {
      const imported = normalizeEnemyBuild(record.build as EnemyBuild);
      setEnemyBuild(imported);
      setActiveMode("workshop");
      setWorkshopSection("enemy");
      setImportMessage(`Импортирован враг: ${imported.name || sourceName}`);
      return true;
    }
    if (record.type?.includes("encounter") || record.roster) {
      const importedScene = { ...emptySceneState(), ...(record.scene ?? {}) };
      const importedRoster = (record.roster ?? []).map((enemy) => normalizeEnemyBuild(enemy));
      const importedCurrent = record.current ? normalizeEnemyBuild(record.current) : undefined;
      setSceneState(importedScene);
      setEnemyRoster(importedRoster);
      if (importedCurrent) setEnemyBuild(importedCurrent);
      setActiveMode("workshop");
      setWorkshopSection("scene");
      setImportMessage(`Импортирована сцена: ${record.scene?.name || sourceName}`);
      return true;
    }
    throw new Error("Не удалось распознать данные файла.");
  }

  async function addMediaAsset(file: File) {
    const dataUrl = await readFileAsDataUrl(file);
    const asset: MediaAsset = {
      id: makeId("asset"),
      name: file.name,
      type: file.type || "image/*",
      dataUrl,
      addedAt: new Date().toISOString(),
    };
    setMediaAssets((current) => [asset, ...current]);
    try {
      await putMediaAsset(asset);
      setImportMessage(`Картинка добавлена: ${file.name}`);
    } catch {
      setImportMessage(`Картинка «${file.name}» добавлена, но не сохранилась в хранилище — после перезагрузки она исчезнет.`);
      throw new Error("картинка добавлена временно, но не сохранилась в хранилище");
    }
  }

  async function importPortableFile(file: File) {
    const before = portableStateRef.current;
    if (file.type === "image/png" || file.name.toLowerCase().endsWith(".png")) {
      const payload = await extractPortablePayload(file);
      if (payload) {
        if (portableStateChanged(before)) throw new Error("Данные изменились во время чтения файла. Импорт отменён; повторите попытку.");
        return importJsonPayload(payload, file.name);
      }
      await addMediaAsset(file);
      return true;
    }
    if (file.type.startsWith("image/")) {
      await addMediaAsset(file);
      return true;
    }
    const text = await file.text();
    if (portableStateChanged(before)) throw new Error("Данные изменились во время чтения файла. Импорт отменён; повторите попытку.");
    return importJsonPayload(JSON.parse(text), file.name);
  }

  async function importPortableFiles(files: FileList | File[]) {
    if (importQueue.current || importRunning.current) { setImportMessage("Импорт уже выполняется. Дождитесь его завершения."); return; }
    const incoming = Array.from(files);
    if (!incoming.length) return;
    importQueue.current = { files: incoming, index: 0 };
    setImportQueueStep((step) => step + 1);
  }

  function removeMediaAsset(id: string) {
    setMediaAssets((current) => current.filter((asset) => asset.id !== id));
    deleteMediaAssetFromDb(id).catch((error) => console.warn("Не удалось удалить картинку из хранилища.", error));
  }

  async function exportHeroCardPng() {
    const title = build.characterName.trim() || "Безымянный герой";
    const archetypes = chosenArchetypes.map((item) => item.nameRu).join(" / ") || "архетип не выбран";
    await downloadPortableCardPng(
      `${safeFileName(title)}.dojo-hero-card.png`,
      {
        title,
        subtitle: `${creationPathLabels[build.creationPath]} · ${archetypes}`,
        kind: "Герой",
        accent: "#7b42b6",
        lines: [
          { label: "Стать", value: itemById(data, build.statId)?.nameRu ?? "не выбрана" },
          { label: "Стойки", value: build.stances.map((stance) => stance.name).join(" · ") },
          { label: "Навыки", value: [...selectedSkills.map((item) => item.nameRu), build.customSkill].filter(Boolean).join(" · ") || "не выбраны" },
          ...build.stances.map((stance, index) => ({
            label: `Стойка ${index + 1}`,
            value: `${itemById(data, stance.formId)?.nameRu ?? "форма"} + ${itemById(data, stance.styleId)?.nameRu ?? "стиль"}`,
          })),
        ],
      },
      {
        type: "panic-at-the-dojo.character-card",
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        build,
      },
    );
  }

  async function exportEnemyCardPng() {
    const scale = enemyScales.find((item) => item.id === enemyBuild.scaleId) ?? enemyScales[0];
    await downloadPortableCardPng(
      `${safeFileName(enemyBuild.name)}.dojo-enemy-card.png`,
      {
        title: enemyBuild.name || "Враг",
        subtitle: `${currentEnemyResolved.kindLabel} ${enemyBuild.level}-го уровня · ${currentEnemyResolved.villain?.title ?? "без архетипа"}`,
        kind: "Враг",
        accent: "#c53d2f",
        lines: [
          { label: "Кость", value: currentEnemyResolved.dice === "-" ? "нет" : currentEnemyResolved.dice },
          { label: "HP", value: `${enemyBuild.hpCurrent}/${enemyBuild.hpMax}` },
          { label: "Масштаб", value: `${scale.label} · лечение ${scale.heal} · щит ${scale.shieldCap}` },
          { label: "Стойка", value: [itemById(data, enemyBuild.formId)?.nameRu, itemById(data, enemyBuild.styleId)?.nameRu].filter(Boolean).join(" + ") || "не выбрана" },
          // Правила выбранного архетипа/приёма попадают на карточку, а не только их названия.
          ...(currentEnemyResolved.villain
            ? [{ label: `Архетип: ${currentEnemyResolved.villain.title}`, value: currentEnemyResolved.villain.body[0] ?? "—" }]
            : []),
          ...(currentEnemyResolved.superMove || currentEnemyResolved.villainMove
            ? [{
                label: `Супер: ${(currentEnemyResolved.superMove ?? currentEnemyResolved.villainMove)!.title}`,
                value: (currentEnemyResolved.superMove ?? currentEnemyResolved.villainMove)!.effect,
              }]
            : []),
          { label: "Преимущество", value: currentEnemyResolved.benefit },
          { label: "Заметки", value: enemyBuild.notes.trim() || "—" },
        ],
      },
      {
        type: "panic-at-the-dojo.enemy-card",
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        build: enemyBuild,
      },
    );
  }

  async function exportEncounterCardPng() {
    const scale = scaleById(sceneState.scaleId);
    const parameters = sceneParameterSummary(sceneState, battleParameterSection);
    await downloadPortableCardPng(
      `${safeFileName(sceneState.name)}.dojo-scene-card.png`,
      {
        title: sceneState.name || "Сцена",
        subtitle: sceneState.location || "локация не указана",
        kind: "Сцена",
        accent: "#1f7a4c",
        lines: [
          { label: "Цель", value: sceneState.objective || "не указана" },
          { label: "Ставки", value: sceneState.stakes || "не указаны" },
          { label: "Причины", value: sceneState.reasons || "не указаны" },
          { label: "Старт", value: sceneState.setupConditions || "обычные условия" },
          { label: "Масштаб", value: `${scale.label} · ${scale.hp} HP · лечение ${scale.heal} · щит ${scale.shieldCap}` },
          { label: "Параметры", value: parameters || "Последний выживший" },
          { label: "Враги", value: enemyRosterResolved.map((enemy) => `${enemy.build.count} x ${enemy.build.name}`).join(" · ") || "пока нет" },
          { label: "План", value: sceneState.plan.trim() || "—" },
          { label: "Заметки", value: sceneState.notes.trim() || "—" },
        ],
      },
      {
        type: "panic-at-the-dojo.encounter-card",
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        scene: sceneState,
        current: enemyBuild,
        roster: enemyRoster,
      },
    );
  }

  if (protectedBuild || protectedHeroes) {
    const protectedData = protectedBuild ?? protectedHeroes!;
    return <main className="appShell" style={{ padding: 32 }}><div role="alert"><h1>Данные сохранены без изменений</h1><p>{protectedData.reason}. Эта версия не может безопасно открыть данные; редактирование и синхронизация отключены.</p>{protectedBuild && <button onClick={() => downloadText("исходный-герой.json", protectedBuild.raw)}>Скачать исходного героя</button>}{protectedHeroes && <button onClick={() => downloadText("исходная-картотека.json", protectedHeroes.raw)}>Скачать исходную картотеку</button>}</div></main>;
  }

  if (!legacyReady && legacyBuild) {
    return <main className="appShell" style={{ padding: 32 }}><div role="status"><h1>{catalogFailed ? "Не удалось загрузить правила" : "Загружаем правила для сохранённого героя"}</h1><p>{catalogFailed ? "Старое сохранение не изменено. Проверьте соединение и обновите страницу." : "В старом сохранении навыки определяются по формам. Дождитесь загрузки полного каталога."}</p><button onClick={() => downloadText("исходный-герой.json", legacyBuild)}>Скачать исходного героя</button>{catalogFailed && <button onClick={() => window.location.reload()}>Повторить загрузку</button>}</div></main>;
  }
  return (
    <main className="appShell">
      <header className={`topbar ${activeMode === "home" ? "topbarHome" : "topbarSection"}`}>
        <button className="brand" onClick={() => setMode("home")} aria-label="На главную">
          <span className="brandMark">道</span>
          <div>
            <h1>Паника в Додзе</h1>
            <p>цифровой компаньон</p>
          </div>
        </button>
        <div className="topbarRight">
          {activeMode !== "home" && (
            <div className="hubBar">
              <div className={`hubSection ${sectionHeaderMeta[activeMode].accentClass}`}>
                <span className="hubSectionName">{sectionHeaderMeta[activeMode].title}</span>
              </div>
              <button className="hubBack" onClick={() => setMode("home")}>
                <ArrowLeft size={16} /> На главную
              </button>
            </div>
          )}
          <button
            className="themeToggle"
            onClick={() => setTheme((current) => (current === "dark" ? "light" : "dark"))}
            aria-label={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
            title={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
          >
            {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </header>

      <section className={`workspace ${activeMode}Layout ${activeMode === "heroes" && (heroSection !== "builder" || activeStep === "path" || activeStep === "export" || (build.creationPath === "vortex" && activeStep === "archetypes")) ? "builderFocused" : ""} ${activeMode === "heroes" && heroSection === "builder" ? "choiceWorkspace" : ""}`}>
        {activeMode === "heroes" && heroSection === "builder" && activeStep !== "path" && activeStep !== "export" && !(build.creationPath === "vortex" && activeStep === "archetypes") && (
        <aside className="libraryPanel">
          <div className="panelHeader">
            <h2>{kindLabels[activeKind]} — {["stances", "forms", "styles"].includes(activeStep) ? `${activeStep === "stances" ? "стойка" : "выбор"} ${Math.max(0, build.stances.findIndex((s) => s.id === activeStanceId)) + 1}` : "выберите вариант"}</h2>
            <span>{visibleItems.length} вариантов</span>
          </div>
          <div className="searchBox">
            <Search size={18} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по названию, тегу, эффекту" />
          </div>
          <div className="tabs">
            {categoryOrder.filter((kind) => {
              if (heroSection !== "builder") return true;
              if (activeStep === "archetypes") return kind === "archetype";
              if (activeStep === "stances") return kind === "form" || kind === "style";
              if (activeStep === "styles") return kind === "style";
              if (activeStep === "forms") return kind === "form";
              if (activeStep === "stat") return kind === "stat";
              if (activeStep === "skills") return kind === "skill";
              return true;
            }).map((kind) => (
              <button key={kind} className={kind === activeKind ? "active" : ""} onClick={() => setActiveKind(kind)}>
                {kindLabels[kind]}
              </button>
            ))}
          </div>
          {(["stances", "forms", "styles"].includes(activeStep)) && <div className="stanceChooser stickyStanceChooser" role="group" aria-label={activeStep === "stances" ? "Выбор стойки" : "Выбор ячейки"}>
            {build.stances.map((stance, index) => <button key={stance.id} type="button" className={activeStanceId === stance.id ? "active" : ""} aria-pressed={activeStanceId === stance.id} onClick={() => setActiveStanceId(stance.id)}><strong>{activeStep === "stances" ? (stance.name || `Стойка ${index + 1}`) : `Выбор ${index + 1}`}</strong><span>{activeStep === "forms" ? (itemById(data, stance.formId)?.nameRu ?? "Форма не выбрана") : activeStep === "styles" ? (itemById(data, stance.styleId)?.nameRu ?? "Стиль не выбран") : `${itemById(data, stance.formId)?.nameRu ?? "Форма не выбрана"} / ${itemById(data, stance.styleId)?.nameRu ?? "Стиль не выбран"}`}</span></button>)}
          </div>}
          <div className="libraryList">
            {activeKind === "style" && build.creationPath !== "vortex" && chosenArchetypes.length === 0 && <p>Сначала выберите архетипы: от них зависят доступные стили. <button type="button" onClick={() => goToBuilderStep("archetypes")}>Перейти к архетипам</button></p>}
            {visibleItems.map((item) => {
              const owner = (item.kind === "form" || item.kind === "style") ? build.stances.find((stance) => (item.kind === "form" ? stance.formId : stance.styleId) === item.id) : undefined;
              const usedElsewhere = !!owner && owner.id !== activeStanceId;
              const ownerLabel = owner && build.creationPath === "vortex" ? `выбор ${build.stances.findIndex((stance) => stance.id === owner.id) + 1}` : owner?.name;
              return (
              <article key={item.id} className={`libraryEntry ${isItemSelected(item) ? "selected" : ""}`}>
                <span className="colorBar" style={{ background: item.color }} />
                <div className="libraryEntryText">
                  <strong className="cardTitle">{item.nameRu}</strong>
                  <span className="cardMeta">{libraryMeta(item)}</span>
                  {(item.roles?.length || item.purpleDice) && <ItemBadges item={item} compact />}
                  <span className="cardSummary">{item.rules.summary}</span>
                </div>
                <div className="libraryEntryActions">
                  <button type="button" onClick={() => { setInspectedItemId(item.id); setShowItemDetails(true); }} aria-label={`Подробнее: ${item.nameRu}`}>Подробнее</button>
                  <button type="button" disabled={usedElsewhere} onClick={() => addItemToBuild(item)} aria-label={usedElsewhere ? `${item.nameRu}: уже занято — ${ownerLabel}` : `${isItemSelected(item) && ["archetype", "skill", "form", "style"].includes(item.kind) ? "Убрать" : "Выбрать"}: ${item.nameRu}`}>
                    {usedElsewhere ? `Уже выбрано: ${ownerLabel}` : isItemSelected(item) ? (item.kind === "stat" ? "Выбрано" : "Убрать") : "Выбрать"}
                  </button>
                </div>
              </article>
            ); })}
          </div>
          {currentSteps.findIndex((step) => step.id === activeStep) < currentSteps.length - 1 && <div className="catalogNext">
            <span aria-live="polite">{activeStep === "archetypes" ? `Архетипы: ${chosenArchetypes.length} из ${creationPathLimit(build.creationPath)}` : activeStep === "stances" ? `Стойки: ${build.stances.filter((stance) => stance.formId && stance.styleId).length} из ${build.stances.length}` : activeStep === "forms" ? `Формы: ${build.stances.filter((stance) => stance.formId).length} из ${build.stances.length}` : activeStep === "styles" ? `Стили: ${build.stances.filter((stance) => stance.styleId).length} из ${build.stances.length}` : activeStep === "stat" ? (build.statId ? "Стать выбрана" : "Выберите стать") : activeStep === "skills" ? `Навыки форм: ${build.skillIds.length} из 3` : ""}</span>
            <button type="button" onClick={() => { const index = currentSteps.findIndex((step) => step.id === activeStep); if (index >= 0 && index < currentSteps.length - 1) goToBuilderStep(currentSteps[index + 1].id); }}>Далее: {currentSteps[currentSteps.findIndex((step) => step.id === activeStep) + 1]?.label}</button>
          </div>}
        </aside>
        )}

        {activeMode === "home" ? (
          <HomeDashboard
            data={data}
            dataReady={dataReady}
            build={build}
            savedHeroesCount={savedHeroes.length}
            enemyRosterCount={enemyRoster.length}
            setMode={setMode}
            setActiveReferenceSectionId={setActiveReferenceSectionId}
          />
        ) : activeMode === "heroes" ? (
        <section className="builderPanel">
          <SectionSwitch
            label="Герои"
            value={heroSection}
            options={[
              { id: "builder", label: "Билдер", meta: "сборка" },
              { id: "saved", label: "Сохраненные", meta: `${savedHeroes.length}` },
              { id: "sheet", label: "Лист", meta: "игра" },
            ]}
            onChange={setHeroSection}
          />

          {heroSection === "builder" ? (
          <>
          <div className="characterHeader">
            <div>
              <label>Имя персонажа</label>
              <input aria-label="Имя персонажа" value={build.characterName} onChange={(event) => patchBuild({ characterName: event.target.value })} />
            </div>
            <div>
              <label>Игрок</label>
              <input aria-label="Игрок" value={build.playerName} onChange={(event) => patchBuild({ playerName: event.target.value })} placeholder="необязательно" />
            </div>
          </div>

          <div className="stepRail">
            {currentSteps.map((step, index) => (
              <button key={step.id} className={activeStep === step.id ? "active" : ""} onClick={() => goToBuilderStep(step.id)}>
                <span>{index + 1}</span>
                {step.label}
              </button>
            ))}
          </div>

          <section className="stepCard" data-active={activeStep === "path"} hidden={activeStep !== "path"}>
            <StepHeader number="1" title="Выберите подход" detail="Героя можно собрать тремя способами: Адепт, Химера или Вихрь." />
            <div className="pathGrid">
              {(["adept", "chimera", "vortex"] as CreationPath[]).map((path) => (
                <button key={path} data-testid={`path-${path}`} className={build.creationPath === path ? "selected" : ""} onClick={() => setCreationPath(path)}>
                  <Route size={18} />
                  <strong>{creationPathLabels[path]}</strong>
                  <span>{creationPathDescriptions[path]}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="stepCard" data-active={activeStep === "archetypes"} hidden={activeStep !== "archetypes"}>
            <StepHeader
              number={build.creationPath === "vortex" ? "3" : "2"}
              title={build.creationPath === "vortex" ? "Способности Вихря" : "Архетипы и способности"}
              detail={build.creationPath === "vortex" ? "Способности определяются архетипами выбранных стилей. Каждый ход выбирайте одну из них, не повторяя её два хода подряд." : `${creationPathLabels[build.creationPath]} выбирает ${creationPathLimit(build.creationPath)} архетип(а/ов).`}
            />
            <div className="selectedGrid">
              {chosenArchetypes.map((item) => (
                <AbilityBlock key={item.id} item={item} path={build.creationPath} />
              ))}
              {chosenArchetypes.length === 0 && <EmptyHint text={build.creationPath === "vortex" ? "Вернитесь к предыдущему шагу и выберите стили: их архетипы определят способности." : "Выберите архетип из списка ниже."} />}
            </div>
          </section>

          {build.creationPath === "vortex" && (["styles", "forms"] as const).map((part) => (
            <section key={part} className="stepCard" hidden={activeStep !== part}>
              <StepHeader number={part === "styles" ? "2" : "4"} title={part === "styles" ? "Выберите три стиля" : "Выберите три формы"}
                detail={part === "styles" ? "Выберите по одному стилю из трёх разных архетипов. Их способности Вихря появятся на следующем шаге." : "Выберите три разные формы. В бою вы сможете сочетать их со стилями заново каждый ход."} />
              <p className="activeChoiceHint">Сейчас выбираете {part === "styles" ? "стиль" : "форму"} № {Math.max(0, build.stances.findIndex((slot) => slot.id === activeStanceId)) + 1}. Чтобы изменить другой выбор, нажмите на него.</p>
              <div className="stanceStack">
                {build.stances.map((slot, index) => (
                  <div key={slot.id} className={`vortexChoice ${activeStanceId === slot.id ? "selected" : ""}`}>
                    <span>{index + 1}</span>
                    <BuildSlot label={part === "styles" ? "Стиль" : "Форма"} item={itemById(data, part === "styles" ? slot.styleId : slot.formId)}
                      empty={part === "styles" ? "Выберите стиль в библиотеке" : "Выберите форму в библиотеке"}
                      onClick={() => { setActiveStanceId(slot.id); setActiveKind(part === "styles" ? "style" : "form"); }} />
                  </div>
                ))}
              </div>
            </section>
          ))}

          <section className="stepCard" data-active={activeStep === "stances"} hidden={activeStep !== "stances"}>
            <StepHeader
              number="3"
              title={build.creationPath === "vortex" ? "Три набора Вихря" : "Три стойки"}
              detail={
                build.creationPath === "vortex"
                  ? "Вихрь не фиксирует стойки навсегда: это три формы, три стиля и три способности, из которых он каждый ход собирает новую стойку."
                  : "Каждая стойка состоит из одной формы и одного стиля; формы и стили не повторяются."
              }
            />
            <p className="activeChoiceHint">Выберите стойку, затем форму и стиль в списке ниже. Нажмите выбранный вариант ещё раз, чтобы убрать его.</p>
            <div className="stanceStack">
              {build.stances.map((stance, index) => {
                if (stance.id !== activeStanceId) return null;
                const form = itemById(data, stance.formId);
                const style = itemById(data, stance.styleId);
                return (
                  <article key={stance.id} className="stanceCard selected">
                    <div className="stanceTop">
                      <span className="stanceIndex">{index + 1}</span>
                      <input
                        value={stance.name}
                        onChange={(event) => setStanceValue(stance.id, { name: event.target.value })}
                        onClick={(event) => event.stopPropagation()}
                      />
                    </div>
                    <div className="stanceParts">
                      <BuildSlot
                        label="Форма"
                        item={form}
                        empty="Выберите форму"
                        onClick={() => {
                          setActiveStanceId(stance.id);
                          if (form) setInspectedItemId(form.id);
                          setActiveKind("form");
                        }}
                      />
                      <BuildSlot
                        label="Стиль"
                        item={style}
                        empty="Выберите стиль"
                        onClick={() => {
                          setActiveStanceId(stance.id);
                          if (style) setInspectedItemId(style.id);
                          setActiveKind("style");
                        }}
                      />
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="stepCard" data-active={activeStep === "stat"} hidden={activeStep !== "stat"}>
            <StepHeader number={build.creationPath === "vortex" ? "5" : "4"} title="Стать" detail="Стать выбирается отдельно и даёт постоянный бонус вне зависимости от стойки." action={<button onClick={() => setActiveKind("stat")}>Открыть стати</button>} />
            <BuildSlot
              label="Выбранная стать"
              item={itemById(data, build.statId)}
              empty="Выберите стать"
              onClick={() => {
                if (build.statId) setInspectedItemId(build.statId);
                setActiveKind("stat");
              }}
            />
          </section>

          <section className="stepCard" data-active={activeStep === "skills"} hidden={activeStep !== "skills"}>
            <StepHeader number={build.creationPath === "vortex" ? "6" : "5"} title="Навыки" detail="Три навыка идут от форм; один из них можно заменить. Четвёртый — свой двусловный навык." action={<button onClick={() => setActiveKind("skill")}>Открыть навыки</button>} />
            {pendingSkillId && (
              <div className="skillReplacement" role="group" aria-label="Выберите навык для замены">
                <strong>Какой навык заменить на «{itemById(data, pendingSkillId)?.nameRu}»?</strong>
                <p>Выберите один из текущих навыков, который хотите убрать.</p>
                {selectedSkills.map((item) => {
                  const candidate = build.skillIds.map((id) => id === item.id ? pendingSkillId : id);
                  const isAllowed = candidate.filter((id) => !standardSkillIds.includes(id)).length <= 1;
                  return <button key={item.id} type="button" disabled={!isAllowed} title={isAllowed ? undefined : "Можно заменить только один навык формы"} onClick={() => replaceSkill(item.id)}>{item.nameRu}</button>;
                })}
                <button type="button" onClick={() => setPendingSkillId(undefined)}>Отмена</button>
              </div>
            )}
            <div className="skillsGrid">
              <div className="skillBox">
                <span>Навыки от выбранных форм</span>
                {standardSkillIds.map((id) => <SkillPill key={id} item={itemById(data, id)} muted={!build.skillIds.includes(id)} />)}
              </div>
              <div className="skillBox">
                <span>Итоговые три навыка форм</span>
                {selectedSkills.map((item) => <SkillPill key={item.id} item={item} />)}
                {selectedSkills.length === 0 && <small>Выберите формы или навыки.</small>}
              </div>
              <div className="skillBox">
                <span>Свой двусловный навык</span>
                <input value={build.customSkill} onChange={(event) => patchBuild({ customSkill: event.target.value })} placeholder="например: Чудаковатый картёжник" />
              </div>
            </div>
          </section>

          <section className="stepCard" hidden={activeStep !== "export"}>
            <StepHeader number={build.creationPath === "vortex" ? "7" : "6"} title="Проверка персонажа" detail="Проверьте сборку и сохраните героя. При желании экспортируйте его." />
            <div className="validationBox">
              {issues.map((issue) => (
                <div key={`${issue.title}-${issue.detail}`} className={`issue ${issue.level}`}>
                  {issue.level === "info" ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                  <div><strong>{issue.title}</strong><span>{issue.detail}</span></div>
                </div>
              ))}
            </div>
            <textarea value={build.notes} onChange={(event) => patchBuild({ notes: event.target.value })} placeholder="Заметки к персонажу" />
            <div className="finishHeroActions">
              <button type="button" className="primaryButton" onClick={() => saveCurrentHero()}>{activeSavedHeroId ? "Обновить сохранение" : "Сохранить героя"}</button>
              <button type="button" onClick={() => setHeroSection("sheet")}>Открыть лист героя</button>
            </div>
            <ExportPanel onExport={(kind) => runExport(kind, data, build)} />
          </section>
          <nav className="builderStepNavigation" aria-label="Шаги создания персонажа">
            <button type="button" disabled={currentSteps.findIndex((step) => step.id === activeStep) <= 0} onClick={() => { const index = currentSteps.findIndex((step) => step.id === activeStep); if (index > 0) goToBuilderStep(currentSteps[index - 1].id); }}>Назад</button>
            <button type="button" disabled={currentSteps.findIndex((step) => step.id === activeStep) < 0 || activeStep === currentSteps[currentSteps.length - 1].id} onClick={() => { const index = currentSteps.findIndex((step) => step.id === activeStep); if (index >= 0 && index < currentSteps.length - 1) goToBuilderStep(currentSteps[index + 1].id); }}>Далее</button>
          </nav>
          </>
          ) : heroSection === "saved" ? (
            <SavedHeroesWorkspace
              data={data}
              build={build}
              savedHeroes={savedHeroes}
              activeSavedHeroId={activeSavedHeroId}
              saveCurrentHero={() => saveCurrentHero()}
              saveAsNewHero={() => saveCurrentHero(true)}
              newHero={newHero}
              loadSavedHero={loadSavedHero}
              deleteSavedHero={deleteSavedHero}
            />
          ) : (
            <CharacterSheetWorkspace
              data={data}
              build={build}
              patchBuild={patchBuild}
              runtime={heroRuntime}
              patchRuntime={patchHeroRuntime}
              adjustToken={adjustHeroToken}
              resetRuntime={resetHeroRuntime}
            />
          )}
        </section>
        ) : activeMode === "reference" ? (
          <section className="referencePanel">
            <ReferenceDashboard
              data={data}
              activeSectionId={activeReferenceSection?.id}
              setActiveKind={setActiveKind}
              setActiveReferenceSectionId={setActiveReferenceSectionId}
            />
            <div ref={referenceReaderRef}>
              <ReferenceReader section={activeReferenceSection} />
            </div>
            <QuickReferencePanel />
          </section>
        ) : activeMode === "workshop" ? (
          <EnemyWorkspace
            data={data}
            workshopSection={workshopSection}
            setWorkshopSection={setWorkshopSection}
            enemy={enemyBuild}
            patchEnemy={patchEnemy}
            adjustEnemyToken={adjustEnemyToken}
            resetEnemyCombat={resetEnemyCombat}
            resolved={currentEnemyResolved}
            roster={enemyRosterResolved}
            scene={sceneState}
            patchScene={patchSceneState}
            applySceneScale={applySceneScale}
            battleParameterSection={battleParameterSection}
            clearSceneRoster={clearSceneRoster}
            presets={encounterPresets}
            savedHeroes={savedHeroes}
            activeSavedHeroId={activeSavedHeroId}
            currentHero={build}
            saveEncounterPreset={saveEncounterPreset}
            saveCurrentHero={() => saveCurrentHero()}
            loadEncounterPreset={loadEncounterPreset}
            deleteEncounterPreset={deleteEncounterPreset}
            openSavedHeroBuilder={openSavedHeroBuilder}
            openSavedHeroSheet={openSavedHeroSheet}
            addEnemyToRoster={addEnemyToRoster}
            startNewEnemy={startNewEnemy}
            loadRosterEnemy={loadRosterEnemy}
            loadEnemyFromRoster={loadEnemyFromRoster}
            removeEnemyFromRoster={removeEnemyFromRoster}
            copyEnemyText={copyEnemyText}
            exportEnemyJson={exportEnemyJson}
            exportEncounterJson={exportEncounterJson}
            advancementSection={enemyAdvancementSection}
            villainSection={villainSection}
            superMoveSection={superMoveSection}
            // В мастерской кнопки «Открыть …» должны переносить в Справочник к нужному
            // разделу, а не молча менять скрытое состояние.
            setActiveReferenceSectionId={(id) => {
              setActiveReferenceSectionId(id);
              setActiveMode("reference");
            }}
            parties={parties}
            activePartyId={activePartyId}
            setActivePartyId={setActivePartyId}
            createParty={createParty}
            patchParty={patchParty}
            deleteParty={deleteParty}
            toggleHeroInParty={toggleHeroInParty}
            exportPartyJson={exportPartyJson}
            discordReady={discordReady}
            sendEnemyToDiscord={sendEnemyToDiscord}
            sendSceneToDiscord={sendSceneToDiscord}
            sendPartyToDiscord={sendPartyToDiscord}
          />
        ) : (
          <ImportExportWorkspace
            data={data}
            build={build}
            importPortableFiles={importPortableFiles}
            exportEnemyJson={exportEnemyJson}
            exportEncounterJson={exportEncounterJson}
            exportHeroCardPng={exportHeroCardPng}
            exportEnemyCardPng={exportEnemyCardPng}
            exportEncounterCardPng={exportEncounterCardPng}
            enemyRosterCount={enemyRoster.length}
            mediaAssets={mediaAssets}
            removeMediaAsset={removeMediaAsset}
            discordSettings={discordSettings}
            patchDiscordSettings={patchDiscordSettings}
            sendDiscordTest={sendDiscordTest}
            sendHeroToDiscord={sendHeroToDiscord}
            discordReady={discordReady}
            cloudConfig={cloudConfig}
            setCloudConfig={setCloudConfig}
            cloudUserEmail={cloudUserEmail}
            setCloudUserEmail={setCloudUserEmail}
            pushToCloud={pushToCloud}
            pullFromCloud={pullFromCloud}
            cloudBusy={cloudBusy}
            notify={setImportMessage}
          />
        )}

        {activeMode === "home" ? null : activeMode === "heroes" ? (
        <aside className="previewPanel">
          <div className="sheetPreview" id="character-sheet-preview">
            <div className="sheetTitle">
              <Sparkles size={22} />
              <div>
                <h2>{buildTitle(data, build)}</h2>
                <p>{itemById(data, build.statId)?.nameRu ?? "Стать не выбрана"} · {build.customSkill || "свой навык не задан"}</p>
              </div>
            </div>
            {chosenArchetypes.map((item) => (
              <div key={item.id} className="sheetAbility">
                <strong>{creationPathLabels[build.creationPath]} {item.nameRu}</strong>
                <p>{archetypeAbility(item, build.creationPath) || "Способность не найдена в данных."}</p>
              </div>
            ))}
            {build.creationPath === "vortex" ? <div className="sheetVortexChoices">
              <p>Формы и стили не закреплены друг за другом: сочетайте их заново каждый ход.</p>
              <strong>Формы</strong>
              <p>{build.stances.map((slot) => itemById(data, slot.formId)?.nameRu ?? "Не выбрана").join(" · ")}</p>
              <strong>Стили</strong>
              <p>{build.stances.map((slot) => itemById(data, slot.styleId)?.nameRu ?? "Не выбран").join(" · ")}</p>
            </div> : build.stances.map((stance, index) => (
              <div className="sheetStance" key={stance.id}>
                <span>{index + 1}</span>
                <div>
                  <strong>{stance.name}</strong>
                  <p>
                    {itemById(data, stance.formId)?.nameRu ?? "Форма"} + {itemById(data, stance.styleId)?.nameRu ?? "Стиль"}
                    {itemById(data, stance.formId)?.actionDice ? ` · ${itemById(data, stance.formId)?.actionDice}` : ""}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <details className="previewDisclosure">
            <summary>Проверка и экспорт</summary>
          <div className="validationBox">
            <h2>Проверка</h2>
            {issues.map((issue) => (
              <div key={`${issue.title}-${issue.detail}`} className={`issue ${issue.level}`}>
                {issue.level === "info" ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                <div>
                  <strong>{issue.title}</strong>
                  <span>{issue.detail}</span>
                </div>
              </div>
            ))}
          </div>

          <ExportPanel onExport={(kind) => runExport(kind, data, build)} />
          </details>
        </aside>
        ) : activeMode === "reference" ? (
          <aside className="previewPanel referenceSide">
            <ReferenceStats data={data} activeSection={activeReferenceSection} />
          </aside>
        ) : activeMode === "workshop" ? (
          <aside className="previewPanel referenceSide">
            <EnemySide
              resolved={currentEnemyResolved}
              roster={enemyRosterResolved}
            scene={sceneState}
            presetCount={encounterPresets.length}
            battleParameterSection={battleParameterSection}
          />
          </aside>
        ) : (
          <aside className="previewPanel referenceSide">
            <ImportExportSide
              itemCount={data.items.length}
              referenceCount={data.referenceSections?.length ?? 0}
              enemyRosterCount={enemyRoster.length}
              mediaCount={mediaAssets.length}
            />
          </aside>
        )}
      </section>

      <dialog ref={itemDetailsDialog} className="itemDetailsDialog" aria-label={inspectedItem ? `Описание: ${inspectedItem.nameRu}` : "Описание элемента"} onClose={() => setShowItemDetails(false)}>
        <div className="itemDetailsToolbar">
          <span>Описание</span>
          {activeMode === "heroes" && heroSection === "builder" && inspectedItem && (
            <button type="button" disabled={!!inspectedOwner && inspectedOwner.id !== activeStanceId} onClick={() => { addItemToBuild(inspectedItem); itemDetailsDialog.current?.close(); }}>
              {inspectedOwner && inspectedOwner.id !== activeStanceId ? "Уже выбрано в другом месте" : isItemSelected(inspectedItem) ? (inspectedItem.kind === "stat" ? "Выбрано" : "Убрать") : "Выбрать"}
            </button>
          )}
          <button type="button" onClick={() => itemDetailsDialog.current?.close()} autoFocus>Закрыть <span aria-hidden="true">×</span></button>
        </div>
        <RulesPanel item={inspectedItem} currentPath={build.creationPath} />
      </dialog>

      {/* Глобальный тост: действия в Мастерской и Справочнике тоже должны давать видимый отклик,
          а не писать в панель, которая отображается только в «Героях» и «Экспорте». */}
      {importMessage && (
        <div className="appToast" role="status" onClick={() => setImportMessage("")}>
          {importMessage}
        </div>
      )}
    </main>
  );
}

// Без границы ошибок любой рантайм-краш даёт молча белый экран.
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("Паника в Додзе: необработанная ошибка интерфейса.", error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crashScreen">
        <h1>道 Что-то сломалось</h1>
        <p>Интерфейс упал с ошибкой. Сохранённые герои и сцены не пострадали — они лежат в хранилище браузера.</p>
        <pre>{this.state.error.message}</pre>
        <button onClick={() => window.location.reload()}>Перезагрузить приложение</button>
      </div>
    );
  }
}

const rootElement = document.getElementById("root") as HTMLElement & { _dojoRoot?: ReturnType<typeof createRoot> };
const root = rootElement._dojoRoot ?? createRoot(rootElement);
rootElement._dojoRoot = root;

function AttributionFooter() {
  return (
    <footer
      style={{
        padding: "10px 12px",
        textAlign: "center",
        fontSize: 11,
        lineHeight: 1.5,
        opacity: 0.5,
      }}
    >
      Неофициальный перевод и инструменты по игре{" "}
      <a href="https://liberigothica.itch.io/panic-at-the-dojo" target="_blank" rel="noopener noreferrer">
        Panic at the Dojo
      </a>{" "}
      (© Vel Mini / Liberi Gothica Games), контент под{" "}
      <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">
        CC&nbsp;BY-SA&nbsp;4.0
      </a>
      . Перевод/адаптация распространяются под той же лицензией. Иллюстрации принадлежат их авторам. Иконки интерфейса —{" "}
      <a href="https://lucide.dev/" target="_blank" rel="noopener noreferrer">
        Lucide
      </a>{" "}
      (
      <a href="https://lucide.dev/license" target="_blank" rel="noopener noreferrer">
        ISC
      </a>
      ).
    </footer>
  );
}

root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
      <AttributionFooter />
    </ErrorBoundary>
  </React.StrictMode>,
);
