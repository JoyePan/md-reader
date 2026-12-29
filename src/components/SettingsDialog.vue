<!-- 阅读、编辑器、导出与应用设置共用同一个对话框。 -->
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useI18n } from "vue-i18n";
import { useReadingSettings } from "../composables/useReadingSettings";
import {
  usePdfStyle,
  type PdfDensity,
  type PdfOrientation,
  type PdfPageSize,
} from "../composables/usePdfStyle";
import { useModalDialog } from "../composables/useModalDialog";
import { usePdfPreview } from "../composables/usePdfPreview";
import {
  getCachedPandocRefDoc,
  setCachedPandocRefDoc,
} from "../composables/useExport";
import ShortcutsDialog from "./ShortcutsDialog.vue";
import ToolIcon from "./ToolIcon.vue";

const { t } = useI18n();
// 文件关联注册（Windows 绿色版手动触发，见后端 register_file_associations）
const associationBusy = ref(false);
const associationStatus = ref<"" | "success" | "error">("");
const associationMessage = ref("");

// ---- pandoc DOCX 参考模板（DOCX 导出的样式基准） ----
// 注意 ref 只在组件创建时读一次缓存；真正的选择结果立即写回 useExport
// 的模块级缓存，导出时从那边取，与对话框是否开着无关。
const pandocRefDoc = ref(getCachedPandocRefDoc() ?? "");

/** 文件选择器挑一个 .docx 作为 pandoc --reference-doc。 */
async function pickPandocRefDoc() {
  const selected = await open({
    multiple: false,
    filters: [{ name: "Word Document", extensions: ["docx"] }],
  });
  if (typeof selected === "string") {
    pandocRefDoc.value = selected;
    setCachedPandocRefDoc(selected);
  }
}

function clearPandocRefDoc() {
  pandocRefDoc.value = "";
  setCachedPandocRefDoc(null);
}

const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ (e: "close"): void }>();

const pages = [
  { id: "reading", label: "settings.tabReading", icon: "preview" },
  { id: "editor", label: "settings.tabEditor", icon: "edit" },
  { id: "export", label: "settings.tabExport", icon: "export" },
  { id: "general", label: "settings.tabGeneral", icon: "settings" },
] as const;

type SettingsPage = (typeof pages)[number]["id"];
const page = ref<SettingsPage>("reading");
const activePage = computed(
  () => pages.find((item) => item.id === page.value) ?? pages[0]
);
const dialog = useModalDialog(() => props.visible);
const settingsContent = ref<HTMLElement>();
const backdropPressed = ref(false);
const showShortcuts = ref(false);

function selectPage(next: SettingsPage) {
  page.value = next;
  settingsContent.value?.scrollTo({ top: 0 });
}

// ---- 阅读设置（排版项的读取/写入全部经 useReadingSettings，含持久化） ----
const {
  settings,
  fontOptions,
  setFontSize,
  setLineHeight,
  setMaxWidth,
  setFontFamily,
  setEditorFontSize,
  setEditorFontFamily,
  setTocPosition,
  setRestoreTabs,
  setShowFormatToolbar,
  setReaderBgLight,
  setReaderBgDark,
  resetReaderBg,
  reset,
} = useReadingSettings();

const readingRanges = [
  { key: "fontSize", min: 12, max: 24, step: 1, set: setFontSize },
  { key: "lineHeight", min: 1.3, max: 2.2, step: 0.05, set: setLineHeight },
  { key: "maxWidth", min: 640, max: 1320, step: 20, set: setMaxWidth },
] as const;

interface ReaderBgPreset {
  i18nKey: string;
  value: string | null; // null = 恢复默认背景（跟随主题）
}

// 亮/暗主题各自的阅读区背景色预设（value 为 null 表示默认）
const lightBgPresets: ReaderBgPreset[] = [
  { i18nKey: "settings.presetDefaultLight", value: null },
  { i18nKey: "settings.presetPaper", value: "#f5f0e6" },
  { i18nKey: "settings.presetEyeCare", value: "#eaf4e2" },
  { i18nKey: "settings.presetLightYellow", value: "#fff8dc" },
];

const darkBgPresets: ReaderBgPreset[] = [
  { i18nKey: "settings.presetDefaultDark", value: null },
  { i18nKey: "settings.presetDarkSlate", value: "#1b222c" },
  { i18nKey: "settings.presetDarkWarm", value: "#151515" },
];

const readerBackgrounds = computed(() => [
  {
    id: "light",
    label: "settings.readerBgLight",
    value: settings.value.readerBgLight,
    defaultColor: "#ffffff",
    presets: lightBgPresets,
    set: setReaderBgLight,
  },
  {
    id: "dark",
    label: "settings.readerBgDark",
    value: settings.value.readerBgDark,
    defaultColor: "#0d1117",
    presets: darkBgPresets,
    set: setReaderBgDark,
  },
]);

/** 留空恢复默认背景。格式无效时回填已有颜色。 */
function commitReaderColor(
  input: HTMLInputElement,
  background: (typeof readerBackgrounds.value)[number]
) {
  const value = input.value.trim().toLowerCase();
  if (!value || /^#[0-9a-f]{6}$/.test(value)) {
    background.set(value || null);
    input.value = value;
  } else {
    input.value = background.value ?? "";
  }
}

// ---- PDF 导出样式（模板/字体/颜色/页面参数，见 usePdfStyle） ----
const {
  settings: pdfStyle,
  templates: pdfTemplates,
  templateCategories: pdfTemplateCategories,
  fontChoices: pdfFontChoices,
  codeFontChoices: pdfCodeFontChoices,
  applyTemplate: applyPdfTemplate,
  setOption: setPdfOption,
  setDensity: setPdfDensity,
  reset: resetPdfStyle,
} = usePdfStyle();

const pdfFontFields = [
  { key: "bodyFont", choices: pdfFontChoices },
  { key: "headingFont", choices: pdfFontChoices },
  { key: "codeFont", choices: pdfCodeFontChoices },
] as const;
const pdfColorFields = [
  "textColor",
  "headingColor",
  "linkColor",
  "codeBg",
  "bgColor",
] as const;
const pdfDensities = ["compact", "standard", "loose"] as const;
const pdfTextRanges = [
  { key: "fontSize", min: 12, max: 24, step: 1 },
  { key: "lineHeight", min: 1.3, max: 2.4, step: 0.05 },
] as const;

// 模板 id → 模板对象映射，模板下拉框按分类分组渲染时按 id 取名
const pdfTemplateMap = computed<Record<string, (typeof pdfTemplates)[number]>>(
  () => {
    const m: Record<string, (typeof pdfTemplates)[number]> = {};
    for (const tpl of pdfTemplates) m[tpl.id] = tpl;
    return m;
  }
);

// PDF 样式实时预览（iframe srcdoc）：compareMode 时并排亮/暗两份
const { previewHtml, previewLight, previewDark, sampleText, compareMode } =
  usePdfPreview();
const comparePreviews = computed(() => [
  { key: "light", html: previewLight.value },
  { key: "dark", html: previewDark.value },
]);

interface SystemFont {
  name: string;
  monospaced: boolean;
}

// 系统字体列表（阅读/编辑器字体的自定义选项），首次打开设置时懒加载
const systemFonts = ref<string[]>([]);

/** 经 system-fonts 插件拉取系统字体，去重 + 过滤隐藏项 + 按中文 locale 排序。 */
async function loadSystemFonts() {
  if (systemFonts.value.length) return;
  try {
    const fonts = await invoke<SystemFont[]>(
      "plugin:system-fonts|get_system_fonts"
    );
    const seen = new Set<string>();
    systemFonts.value = fonts
      .filter((f) => {
        if (!f.name || f.name.startsWith(".") || seen.has(f.name)) return false;
        seen.add(f.name);
        return true;
      })
      .map((f) => f.name)
      .sort((a, b) => a.localeCompare(b, "zh-CN"));
  } catch {
    /* ignore: 字体列表拉不到就用内置选项 */
  }
}

// 每次打开设置对话框才加载字体（避免启动时无谓的 IPC 往返）
watch(
  () => props.visible,
  (v) => {
    if (v) void loadSystemFonts();
    else showShortcuts.value = false;
  }
);

/** 调用后端注册 Windows 文件关联（绿色版 .md 双击打开）。 */
async function registerAssociations() {
  associationBusy.value = true;
  associationStatus.value = "";
  associationMessage.value = "";
  try {
    await invoke("register_file_associations");
    associationStatus.value = "success";
    associationMessage.value = t("settings.associationSuccess");
  } catch (e: any) {
    associationStatus.value = "error";
    associationMessage.value = `${t("settings.associationFailed")}: ${e?.message ?? e}`;
  } finally {
    associationBusy.value = false;
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="settings-dialog"
    aria-labelledby="settings-title"
    @cancel.prevent="emit('close')"
    @pointerdown="backdropPressed = $event.target === dialog"
    @click.self="backdropPressed && emit('close')"
  >
    <div class="settings-frame">
      <header class="settings-header">
        <h1 id="settings-title">{{ t("settings.title") }}</h1>
        <button
          type="button"
          class="close-button"
          :aria-label="t('settings.close')"
          @click="emit('close')"
        >
          <span aria-hidden="true">×</span>
        </button>
      </header>

      <div class="settings-layout">
        <nav class="settings-nav" :aria-label="t('settings.title')">
          <button
            v-for="item in pages"
            :key="item.id"
            type="button"
            class="nav-item"
            :aria-current="page === item.id ? 'page' : undefined"
            :autofocus="page === item.id"
            @click="selectPage(item.id)"
          >
            <ToolIcon :name="item.icon" />
            {{ t(item.label) }}
          </button>
        </nav>

        <div ref="settingsContent" class="settings-content">
          <h2 class="page-title">{{ t(activePage.label) }}</h2>

          <template v-if="page === 'reading'">
            <section class="setting-section" aria-labelledby="reading-layout">
              <h3 id="reading-layout">{{ t("settings.typography") }}</h3>
              <div class="setting-list">
                <div
                  v-for="field in readingRanges"
                  :key="field.key"
                  class="setting-row"
                >
                  <label :for="'reading-' + field.key">{{
                    t("settings." + field.key)
                  }}</label>
                  <div class="setting-control range-control">
                    <input
                      :id="'reading-' + field.key"
                      type="range"
                      :value="settings[field.key]"
                      :min="field.min"
                      :max="field.max"
                      :step="field.step"
                      @input="
                        field.set(
                          ($event.target as HTMLInputElement).valueAsNumber
                        )
                      "
                    />
                    <span class="control-value">
                      {{
                        field.key === "lineHeight"
                          ? settings.lineHeight.toFixed(2)
                          : settings[field.key] + " px"
                      }}
                    </span>
                  </div>
                </div>

                <div class="setting-row">
                  <label for="reading-font">{{
                    t("settings.fontFamily")
                  }}</label>
                  <select
                    id="reading-font"
                    class="setting-control"
                    :value="settings.fontFamily"
                    @change="
                      setFontFamily(($event.target as HTMLSelectElement).value)
                    "
                  >
                    <option
                      v-for="opt in fontOptions"
                      :key="opt.value"
                      :value="opt.value"
                    >
                      {{ opt.label }}
                    </option>
                    <option
                      v-if="
                        !fontOptions.some(
                          (opt) => opt.value === settings.fontFamily
                        ) && !systemFonts.includes(settings.fontFamily)
                      "
                      :value="settings.fontFamily"
                    >
                      {{ settings.fontFamily }}
                    </option>
                    <optgroup
                      v-if="systemFonts.length"
                      :label="t('settings.systemFonts')"
                    >
                      <option
                        v-for="name in systemFonts"
                        :key="name"
                        :value="name"
                      >
                        {{ name }}
                      </option>
                    </optgroup>
                  </select>
                </div>

                <div class="setting-row">
                  <label for="reading-toc">{{
                    t("settings.tocPosition")
                  }}</label>
                  <select
                    id="reading-toc"
                    class="setting-control"
                    :value="settings.tocPosition"
                    @change="
                      setTocPosition(
                        ($event.target as HTMLSelectElement).value as
                          | 'left'
                          | 'right'
                      )
                    "
                  >
                    <option value="left">{{ t("settings.tocLeft") }}</option>
                    <option value="right">{{ t("settings.tocRight") }}</option>
                  </select>
                </div>
              </div>
            </section>

            <section
              class="setting-section"
              aria-labelledby="reading-background"
            >
              <div class="section-heading">
                <h3 id="reading-background">{{ t("settings.readerBg") }}</h3>
                <button type="button" class="button" @click="resetReaderBg">
                  {{ t("settings.readerBgResetAll") }}
                </button>
              </div>
              <div class="setting-list">
                <div
                  v-for="background in readerBackgrounds"
                  :key="background.id"
                  class="background-row"
                >
                  <div class="setting-line">
                    <label :for="'reading-color-' + background.id">{{
                      t(background.label)
                    }}</label>
                    <div class="color-control">
                      <input
                        :id="'reading-color-' + background.id"
                        type="color"
                        :value="background.value ?? background.defaultColor"
                        @input="
                          background.set(
                            ($event.target as HTMLInputElement).value
                          )
                        "
                      />
                      <input
                        type="text"
                        class="hex-input"
                        spellcheck="false"
                        :aria-label="
                          t('settings.readerBgHex', {
                            theme: t(background.label),
                          })
                        "
                        :value="background.value ?? ''"
                        :placeholder="background.defaultColor.toUpperCase()"
                        @change="
                          commitReaderColor(
                            $event.target as HTMLInputElement,
                            background
                          )
                        "
                        @keydown.enter="
                          commitReaderColor(
                            $event.target as HTMLInputElement,
                            background
                          )
                        "
                      />
                    </div>
                  </div>
                  <div
                    class="background-presets"
                    role="group"
                    :aria-label="t(background.label)"
                  >
                    <button
                      v-for="preset in background.presets"
                      :key="preset.i18nKey"
                      type="button"
                      class="preset-button"
                      :aria-pressed="background.value === preset.value"
                      @click="background.set(preset.value)"
                    >
                      <span
                        class="swatch"
                        aria-hidden="true"
                        :style="{
                          backgroundColor:
                            preset.value ?? background.defaultColor,
                        }"
                      ></span>
                      {{ t(preset.i18nKey) }}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </template>

          <template v-else-if="page === 'editor'">
            <div class="setting-list">
              <div class="setting-row">
                <label for="editor-font-size">{{
                  t("settings.editorFontSize")
                }}</label>
                <div class="setting-control range-control">
                  <input
                    id="editor-font-size"
                    type="range"
                    :value="settings.editorFontSize"
                    min="12"
                    max="24"
                    step="1"
                    @input="
                      setEditorFontSize(
                        ($event.target as HTMLInputElement).valueAsNumber
                      )
                    "
                  />
                  <span class="control-value"
                    >{{ settings.editorFontSize }} px</span
                  >
                </div>
              </div>

              <div class="setting-row">
                <label for="editor-font">{{
                  t("settings.editorFontFamily")
                }}</label>
                <select
                  id="editor-font"
                  class="setting-control"
                  :value="settings.editorFontFamily"
                  @change="
                    setEditorFontFamily(
                      ($event.target as HTMLSelectElement).value
                    )
                  "
                >
                  <option value="mono">{{ t("settings.mono") }}</option>
                  <option
                    v-if="
                      settings.editorFontFamily !== 'mono' &&
                      !systemFonts.includes(settings.editorFontFamily)
                    "
                    :value="settings.editorFontFamily"
                  >
                    {{ settings.editorFontFamily }}
                  </option>
                  <optgroup
                    v-if="systemFonts.length"
                    :label="t('settings.systemFonts')"
                  >
                    <option
                      v-for="name in systemFonts"
                      :key="name"
                      :value="name"
                    >
                      {{ name }}
                    </option>
                  </optgroup>
                </select>
              </div>

              <div class="setting-row">
                <div>
                  <label for="editor-toolbar">{{
                    t("settings.formatToolbar")
                  }}</label>
                  <p id="editor-toolbar-hint" class="setting-hint">
                    {{ t("settings.formatToolbarHint") }}
                  </p>
                </div>
                <input
                  id="editor-toolbar"
                  class="setting-switch"
                  type="checkbox"
                  role="switch"
                  aria-describedby="editor-toolbar-hint"
                  :checked="settings.showFormatToolbar"
                  @change="
                    setShowFormatToolbar(
                      ($event.target as HTMLInputElement).checked
                    )
                  "
                />
              </div>
            </div>
          </template>

          <template v-else-if="visible && page === 'export'">
            <section class="setting-section" aria-labelledby="word-template">
              <h3 id="word-template">{{ t("settings.pandocTemplate") }}</h3>
              <div class="setting-list">
                <div class="setting-row action-row">
                  <div>
                    <p
                      v-if="pandocRefDoc"
                      class="file-path"
                      :title="pandocRefDoc"
                    >
                      {{ pandocRefDoc }}
                    </p>
                    <p v-else class="setting-hint">
                      {{ t("settings.pandocTemplateHint") }}
                    </p>
                  </div>
                  <div class="button-group">
                    <button
                      type="button"
                      class="button"
                      @click="pickPandocRefDoc"
                    >
                      {{ t("settings.chooseTemplate") }}
                    </button>
                    <button
                      v-if="pandocRefDoc"
                      type="button"
                      class="button"
                      @click="clearPandocRefDoc"
                    >
                      {{ t("settings.clearTemplate") }}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            <section class="setting-section" aria-labelledby="pdf-style">
              <div class="section-heading">
                <h3 id="pdf-style">{{ t("pdfStyle.title") }}</h3>
                <button type="button" class="button" @click="resetPdfStyle">
                  {{ t("pdfStyle.reset") }}
                </button>
              </div>
              <p class="setting-hint">{{ t("pdfStyle.previewNote") }}</p>

              <div class="setting-list">
                <div class="setting-row">
                  <label for="pdf-template">{{ t("pdfStyle.template") }}</label>
                  <select
                    id="pdf-template"
                    class="setting-control"
                    :value="pdfStyle.templateId"
                    @change="
                      applyPdfTemplate(
                        ($event.target as HTMLSelectElement).value
                      )
                    "
                  >
                    <optgroup
                      v-for="category in pdfTemplateCategories"
                      :key="category.id"
                      :label="t(category.i18nKey)"
                    >
                      <option
                        v-for="id in category.items"
                        :key="id"
                        :value="id"
                      >
                        {{ t(pdfTemplateMap[id].i18nKey) }}
                      </option>
                    </optgroup>
                    <option
                      v-if="pdfStyle.templateId === 'custom'"
                      value="custom"
                    >
                      {{ t("pdfStyle.custom") }}
                    </option>
                  </select>
                </div>

                <div class="preview-box">
                  <div class="setting-line">
                    <h4>{{ t("pdfStyle.preview") }}</h4>
                    <button
                      type="button"
                      class="button"
                      :aria-pressed="compareMode"
                      @click="compareMode = !compareMode"
                    >
                      {{ t("pdfStyle.compare") }}
                    </button>
                  </div>
                  <textarea
                    v-model="sampleText"
                    :aria-label="t('pdfStyle.sampleText')"
                    :placeholder="t('pdfStyle.sampleText')"
                    rows="3"
                    spellcheck="false"
                  ></textarea>
                  <div v-if="compareMode" class="preview-compare">
                    <div
                      v-for="preview in comparePreviews"
                      :key="preview.key"
                      class="preview-column"
                    >
                      <span class="setting-hint">{{
                        t("pdfStyle." + preview.key)
                      }}</span>
                      <iframe
                        class="pdf-preview"
                        :srcdoc="preview.html"
                        :title="t('pdfStyle.' + preview.key)"
                      ></iframe>
                    </div>
                  </div>
                  <iframe
                    v-else
                    class="pdf-preview"
                    :srcdoc="previewHtml"
                    :title="t('pdfStyle.preview')"
                  ></iframe>
                </div>

                <div
                  v-for="field in pdfFontFields"
                  :key="field.key"
                  class="setting-row"
                >
                  <label :for="'pdf-' + field.key">{{
                    t("pdfStyle." + field.key)
                  }}</label>
                  <select
                    :id="'pdf-' + field.key"
                    class="setting-control"
                    :value="pdfStyle[field.key]"
                    @change="
                      setPdfOption(
                        field.key,
                        ($event.target as HTMLSelectElement).value
                      )
                    "
                  >
                    <option
                      v-for="font in field.choices"
                      :key="font.value"
                      :value="font.value"
                    >
                      {{ font.label }}
                    </option>
                  </select>
                </div>

                <div
                  v-for="field in pdfTextRanges"
                  :key="field.key"
                  class="setting-row"
                >
                  <label :for="'pdf-' + field.key">{{
                    t("pdfStyle." + field.key)
                  }}</label>
                  <div class="setting-control range-control">
                    <input
                      :id="'pdf-' + field.key"
                      type="range"
                      :value="pdfStyle[field.key]"
                      :min="field.min"
                      :max="field.max"
                      :step="field.step"
                      @input="
                        setPdfOption(
                          field.key,
                          ($event.target as HTMLInputElement).valueAsNumber
                        )
                      "
                    />
                    <span class="control-value">
                      {{
                        field.key === "lineHeight"
                          ? pdfStyle.lineHeight.toFixed(2)
                          : pdfStyle[field.key] + " px"
                      }}
                    </span>
                  </div>
                </div>

                <div class="setting-row">
                  <label for="pdf-density">{{ t("pdfStyle.density") }}</label>
                  <select
                    id="pdf-density"
                    class="setting-control"
                    :value="pdfStyle.density"
                    @change="
                      setPdfDensity(
                        ($event.target as HTMLSelectElement).value as PdfDensity
                      )
                    "
                  >
                    <option
                      v-for="density in pdfDensities"
                      :key="density"
                      :value="density"
                    >
                      {{ t("pdfStyle." + density) }}
                    </option>
                  </select>
                </div>
              </div>

              <h4 class="subsection-title">{{ t("pdfStyle.colors") }}</h4>
              <div class="setting-list">
                <div
                  v-for="key in pdfColorFields"
                  :key="key"
                  class="setting-row"
                >
                  <label :for="'pdf-' + key">{{ t("pdfStyle." + key) }}</label>
                  <div class="color-control">
                    <input
                      :id="'pdf-' + key"
                      type="color"
                      :value="pdfStyle[key]"
                      @input="
                        setPdfOption(
                          key,
                          ($event.target as HTMLInputElement).value
                        )
                      "
                    />
                    <span class="color-value">{{ pdfStyle[key] }}</span>
                  </div>
                </div>
              </div>

              <h4 class="subsection-title">{{ t("pdfStyle.pageLayout") }}</h4>
              <div class="setting-list">
                <div class="setting-row">
                  <label for="pdf-page-size">{{
                    t("pdfStyle.pageSize")
                  }}</label>
                  <select
                    id="pdf-page-size"
                    class="setting-control"
                    :value="pdfStyle.pageSize"
                    @change="
                      setPdfOption(
                        'pageSize',
                        ($event.target as HTMLSelectElement)
                          .value as PdfPageSize
                      )
                    "
                  >
                    <option value="A4">{{ t("pdfStyle.a4") }}</option>
                    <option value="Letter">{{ t("pdfStyle.letter") }}</option>
                  </select>
                </div>

                <div class="setting-row">
                  <label for="pdf-orientation">{{
                    t("pdfStyle.orientation")
                  }}</label>
                  <select
                    id="pdf-orientation"
                    class="setting-control"
                    :value="pdfStyle.orientation"
                    @change="
                      setPdfOption(
                        'orientation',
                        ($event.target as HTMLSelectElement)
                          .value as PdfOrientation
                      )
                    "
                  >
                    <option value="portrait">
                      {{ t("pdfStyle.portrait") }}
                    </option>
                    <option value="landscape">
                      {{ t("pdfStyle.landscape") }}
                    </option>
                  </select>
                </div>

                <div class="setting-row">
                  <label for="pdf-margin">{{ t("pdfStyle.pageMargin") }}</label>
                  <div class="setting-control range-control">
                    <input
                      id="pdf-margin"
                      type="range"
                      :value="pdfStyle.pageMargin"
                      min="5"
                      max="40"
                      step="1"
                      @input="
                        setPdfOption(
                          'pageMargin',
                          ($event.target as HTMLInputElement).valueAsNumber
                        )
                      "
                    />
                    <span class="control-value"
                      >{{ pdfStyle.pageMargin }} mm</span
                    >
                  </div>
                </div>
              </div>
            </section>
          </template>

          <template v-else-if="page === 'general'">
            <div class="setting-list">
              <div class="setting-row">
                <div>
                  <label for="restore-tabs">{{
                    t("settings.restoreTabs")
                  }}</label>
                  <p id="restore-tabs-hint" class="setting-hint">
                    {{ t("settings.restoreTabsHint") }}
                  </p>
                </div>
                <input
                  id="restore-tabs"
                  class="setting-switch"
                  type="checkbox"
                  role="switch"
                  aria-describedby="restore-tabs-hint"
                  :checked="settings.restoreTabs"
                  @change="
                    setRestoreTabs(($event.target as HTMLInputElement).checked)
                  "
                />
              </div>

              <div class="setting-row action-row">
                <div>
                  <h3>{{ t("shortcuts.title") }}</h3>
                  <p class="setting-hint">{{ t("shortcuts.hint") }}</p>
                </div>
                <button
                  type="button"
                  class="button"
                  @click="showShortcuts = true"
                >
                  {{ t("shortcuts.view") }}
                </button>
              </div>

              <div class="setting-row action-row">
                <div>
                  <h3>{{ t("settings.fileAssociation") }}</h3>
                  <p class="setting-hint">
                    {{ t("settings.fileAssociationHint") }}
                  </p>
                  <p
                    v-if="associationMessage"
                    role="status"
                    class="status-message"
                    :class="associationStatus"
                  >
                    {{ associationMessage }}
                  </p>
                </div>
                <button
                  type="button"
                  class="button"
                  :disabled="associationBusy"
                  @click="registerAssociations"
                >
                  {{
                    t(
                      associationBusy
                        ? "settings.registering"
                        : "settings.registerAssociation"
                    )
                  }}
                </button>
              </div>

              <div class="setting-row action-row">
                <div>
                  <h3>{{ t("settings.resetTitle") }}</h3>
                  <p class="setting-hint">{{ t("settings.resetHint") }}</p>
                </div>
                <button type="button" class="button" @click="reset">
                  {{ t("settings.reset") }}
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>

      <footer class="settings-footer">
        <button type="button" class="button primary" @click="emit('close')">
          {{ t("settings.done") }}
        </button>
      </footer>
    </div>
  </dialog>
  <ShortcutsDialog
    :visible="visible && showShortcuts"
    @close="showShortcuts = false"
  />
</template>

<style scoped>
.settings-dialog {
  width: min(864px, calc(100vw - 28px));
  height: min(636px, calc(100vh - 28px));
  max-width: none;
  max-height: none;
  padding: 0;
  overflow: hidden;
  background: var(--bg);
  color: var(--fg);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 20px 64px rgb(0 0 0 / 26%);
  font-size: 13px;
}

.settings-dialog::backdrop {
  background: rgb(12 18 28 / 42%);
}

.settings-frame {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  height: 100%;
}

.settings-header,
.settings-footer {
  display: flex;
  align-items: center;
  padding: 10px 20px;
  background: var(--bg-toolbar);
}

.settings-header {
  justify-content: space-between;
  border-bottom: 1px solid var(--border);
}

.settings-header h1 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
}

.close-button {
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--fg-muted);
  cursor: pointer;
  font: inherit;
  font-size: 22px;
  line-height: 1;
}

.close-button:hover {
  color: var(--fg);
  background: var(--bg-btn-hover);
}

.settings-layout {
  display: grid;
  grid-template-columns: clamp(124px, 20vw, 172px) minmax(0, 1fr);
  min-height: 0;
}

.settings-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
  padding: 16px 10px;
  background: var(--shell-sidebar-bg);
  border-inline-end: 1px solid var(--border);
}

.nav-item {
  display: flex;
  gap: 9px;
  align-items: center;
  min-height: 36px;
  padding: 6px 10px;
  text-align: start;
  font: inherit;
  background: transparent;
  color: var(--fg);
  border: 1px solid transparent;
  border-radius: 6px;
  cursor: pointer;
}

.nav-item :deep(svg) {
  width: 16px;
  height: 16px;
}

.nav-item:hover {
  background: var(--tree-row-hover-bg);
}

.nav-item[aria-current="page"] {
  color: var(--tool-accent, var(--tree-row-active-color));
  background: color-mix(in srgb, var(--tool-accent, var(--link)) 12%, transparent);
  box-shadow: inset 2px 0 var(--tool-accent, var(--shell-tab-active-border));
  font-weight: 600;
}

.settings-content {
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: 22px 26px 24px;
}

.page-title {
  margin: 0 0 16px;
  font-size: 22px;
  font-weight: 650;
  line-height: 1.25;
}

.setting-section + .setting-section {
  margin-top: 22px;
}

.setting-section > h3,
.section-heading {
  margin: 0 0 8px;
}

.section-heading,
.setting-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  flex-wrap: wrap;
}

.setting-section h3,
.setting-list h3,
.setting-list h4,
.subsection-title {
  font-size: 13px;
  line-height: 1.4;
  font-weight: 600;
}

.section-heading h3,
.setting-list h3,
.setting-list h4 {
  margin: 0;
}

.subsection-title {
  margin: 16px 0 8px;
}

.setting-list {
  border: 1px solid var(--border);
  border-radius: 8px;
}

.setting-list > :not(:first-child) {
  border-top: 1px solid var(--border);
}

.setting-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  padding: 7px 14px;
}

.setting-row > :last-child {
  justify-self: end;
}

.setting-hint,
.status-message,
.file-path {
  margin: 4px 0 0;
  color: var(--fg-muted);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.setting-section > .setting-hint {
  margin-bottom: 8px;
}

.action-row > div > p:first-child {
  margin-top: 0;
}

.status-message.success {
  color: var(--mdr-success);
}

.status-message.error {
  color: var(--mdr-danger);
}

.file-path {
  color: var(--fg);
}

.setting-control {
  width: clamp(145px, 25vw, 248px);
  min-width: 0;
}

.settings-dialog select,
.settings-dialog textarea,
.hex-input {
  background: var(--bg-btn);
  color: var(--fg);
  border: 1px solid var(--border);
  border-radius: 6px;
  font: inherit;
}

.settings-dialog select {
  height: 32px;
  padding-inline: 8px;
}

.range-control {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 52px;
  align-items: center;
  gap: 8px;
}

.range-control input {
  width: 100%;
  margin: 0;
  accent-color: var(--tool-accent, var(--link));
}

.control-value,
.color-value {
  color: var(--fg-muted);
  text-align: end;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.setting-switch {
  appearance: none;
  display: flex;
  align-items: center;
  width: 38px;
  height: 22px;
  margin: 0;
  padding: 3px;
  color: var(--fg-muted);
  background: var(--bg-btn);
  border: 1px solid currentColor;
  border-radius: 11px;
  cursor: pointer;
}

.setting-switch::before {
  content: "";
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: currentColor;
}

.setting-switch:checked {
  justify-content: flex-end;
  color: var(--bg);
  background: var(--tool-accent, var(--link));
  border-color: var(--tool-accent, var(--link));
}

.background-row {
  padding: 10px 14px;
}

.color-control,
.background-presets,
.button-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.background-presets,
.button-group {
  flex-wrap: wrap;
}

.button-group {
  justify-content: flex-end;
  max-width: 220px;
}

.background-presets {
  margin-top: 8px;
}

.color-control input[type="color"] {
  display: block;
  width: 34px;
  height: 29px;
  padding: 3px;
  background: var(--bg-btn);
  border: 1px solid var(--border);
  border-radius: 5px;
  cursor: pointer;
}

.color-control input[type="color"]::-webkit-color-swatch-wrapper {
  padding: 0;
}

.color-control input[type="color"]::-webkit-color-swatch {
  border: 1px solid var(--border);
  border-radius: 2px;
}

.hex-input {
  width: 88px;
  height: 29px;
  padding-inline: 6px;
}

.hex-input,
.color-value {
  font-family: ui-monospace, Consolas, monospace;
}

.color-value {
  min-width: 62px;
}

.button,
.preset-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-btn);
  color: var(--fg);
  border: 1px solid var(--border);
  border-radius: 6px;
  font: inherit;
  cursor: pointer;
}

.button {
  min-height: 32px;
  padding: 4px 11px;
  white-space: nowrap;
}

.preset-button {
  min-height: 28px;
  padding: 3px 8px;
  gap: 6px;
  font-size: 12px;
}

.swatch {
  width: 12px;
  height: 12px;
  border: 1px solid var(--border);
  border-radius: 3px;
}

.button:hover:not(:disabled),
.preset-button:hover {
  background: var(--bg-btn-hover);
}

.button[aria-pressed="true"],
.preset-button[aria-pressed="true"] {
  color: var(--tool-accent, var(--link));
  border-color: var(--tool-accent, var(--link));
  background: color-mix(in srgb, var(--tool-accent, var(--link)) 10%, var(--bg));
}

.button:disabled {
  opacity: 0.6;
  cursor: default;
}

.settings-dialog :is(button, input, select, textarea):focus-visible {
  outline: 2px solid var(--tool-accent, var(--link));
  outline-offset: 2px;
}

.settings-footer {
  justify-content: flex-end;
  border-top: 1px solid var(--border);
}

.button.primary {
  min-width: 84px;
  background: var(--tool-accent, var(--link));
  border-color: var(--tool-accent, var(--link));
  color: var(--bg);
  font-weight: 600;
}

.button.primary:hover {
  background: color-mix(in srgb, var(--tool-accent, var(--link)) 86%, var(--bg));
}

.preview-box {
  display: grid;
  gap: 8px;
  padding: 12px 14px;
  min-width: 0;
  background: var(--bg-toolbar);
}

.preview-box textarea {
  width: 100%;
  min-height: 50px;
  padding: 6px 8px;
  resize: vertical;
  font-family: ui-monospace, Consolas, monospace;
}

.preview-compare {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.preview-column {
  display: grid;
  gap: 4px;
}

.pdf-preview {
  display: block;
  width: 100%;
  height: 192px;
  border: 1px solid var(--border);
  border-radius: 6px;
}

@media (max-width: 680px) {
  .settings-content {
    padding: 16px 14px 18px;
  }

  .setting-row,
  .background-row,
  .preview-box {
    padding-inline: 10px;
  }

  .action-row .button-group {
    max-width: 150px;
  }
}

@media (max-width: 485px) {
  .settings-layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }

  .settings-nav {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    padding: 6px;
    border-inline-end: none;
    border-bottom: 1px solid var(--border);
  }

  .nav-item {
    justify-content: center;
    gap: 4px;
    padding-inline: 2px;
  }
}

@media (forced-colors: active) {
  .nav-item[aria-current="page"],
  .button[aria-pressed="true"],
  .preset-button[aria-pressed="true"] {
    border-color: Highlight;
  }

  .setting-switch {
    appearance: auto;
    width: auto;
    height: auto;
  }

  .setting-switch::before {
    content: none;
  }
}
</style>
