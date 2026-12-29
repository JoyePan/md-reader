<!--
  Markdown 编辑器：CodeMirror 6 集成。
  - 主题/只读/快捷键用 Compartment 动态重配（无需重建编辑器）
  - 快捷键（加粗/高亮/行内代码等）从 useShortcuts 的用户可改绑定生成，
    绑定变更时热更新 keymap
  - 内置 CodeMirror 查找/替换面板 + 自绘的「当前/总数」计数器
  - 顶部格式化工具栏（标题级别/行内格式/块级格式），可在阅读设置里关闭
  - 粘贴图片自动落盘到文档同目录 images/ 并插入相对链接
  对外（defineExpose）提供 App.vue 键盘分发用的接口：查找/替换/跳行/
  可视行定位与滚动（编辑↔预览切换的位置同步锚点）。
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { basicSetup } from "codemirror";
import {
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  Range,
  RangeSetBuilder,
  type ChangeSpec,
  type Extension,
  type SelectionRange,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  drawSelection,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import {
  indentWithTab,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import {
  getSearchQuery,
  gotoLine,
  openSearchPanel,
  search,
  searchKeymap,
  searchPanelOpen,
} from "@codemirror/search";
import { oneDark } from "@codemirror/theme-one-dark";
import { mkdir, writeFile } from "@tauri-apps/plugin-fs";
import { useShortcuts } from "../composables/useShortcuts";
import ToolIcon from "./ToolIcon.vue";

const props = defineProps<{
  modelValue: string;
  theme: "light" | "dark";
  readonly?: boolean;
  currentFile?: string;
  /** 是否显示顶部格式化工具栏（阅读设置里可关，默认开）。 */
  showToolbar?: boolean;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
  (e: "ready"): void;
  (e: "toggle-mode"): void;
  /** 编辑区滚动/换文档后上报顶部可见源码行（1-based），驱动编辑态大纲高亮。 */
  (e: "scroll-line", line: number): void;
}>();

const host = ref<HTMLElement | null>(null);
// 默认使用实时格式化编辑，只有光标所在行显示 Markdown 标记。
const sourceMode = ref(false);
// 自绘查找计数器状态（CM 自带面板没有这个信息）
const searchCounter = ref({ visible: false, current: 0, total: 0 });
// 当前选区首行的标题级别（0=正文），驱动工具栏下拉回显
const currentHeading = ref(0);
const canUndo = ref(false);
const canRedo = ref(false);
let view: EditorView | null = null;
let searchCounterTimer: number | null = null;
// 上次计数器计算时的查询指纹，内容/选区没变就跳过重算
let lastSearchKey = "";

// 三个 Compartment：主题/只读/快捷键的运行时热切换
const themeCompartment = new Compartment();
const editableCompartment = new Compartment();
const keymapCompartment = new Compartment();
const visualModeCompartment = new Compartment();
const { t } = useI18n();
const {
  getBinding,
  toCodeMirror,
  overrides,
  isEnabled,
  disabled,
  formatBinding,
} = useShortcuts();
// 让查找面板的「替换/全部替换」按钮显示出来（默认只搜不换）
const replacePanelTheme = EditorView.baseTheme({
  ".cm-panel.cm-search [name=replace]": {
    display: "inline-block",
  },
  ".cm-panel.cm-search [name=replaceAll]": {
    display: "inline-block",
  },
});

/** 列表标记用轻量文本组件绘制，文档本身仍保留原始 Markdown。 */
class MarkdownMarkerWidget extends WidgetType {
  constructor(readonly label: string) {
    super();
  }

  toDOM() {
    const marker = document.createElement("span");
    marker.className = "cm-md-list-marker";
    marker.textContent = this.label;
    return marker;
  }

  eq(other: WidgetType) {
    return other instanceof MarkdownMarkerWidget && this.label === other.label;
  }
}

class TaskCheckboxWidget extends WidgetType {
  constructor(
    readonly editor: EditorView,
    readonly position: number,
    readonly checked: boolean
  ) {
    super();
  }

  toDOM() {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = this.checked;
    checkbox.className = "cm-md-task-checkbox";
    checkbox.setAttribute("aria-label", "Toggle task");
    checkbox.addEventListener("change", () => {
      this.editor.dispatch({
        changes: {
          from: this.position,
          to: this.position + 3,
          insert: checkbox.checked ? "[x]" : "[ ]",
        },
        userEvent: "input",
      });
    });
    return checkbox;
  }

  eq(other: WidgetType) {
    return (
      other instanceof TaskCheckboxWidget &&
      other.position === this.position &&
      other.checked === this.checked
    );
  }

  ignoreEvent() {
    return true;
  }
}

const visualSyntaxMarks = new Set([
  "HeaderMark",
  "EmphasisMark",
  "CodeMark",
  "QuoteMark",
]);

/**
 * 显示阅读式排版，同时在光标所在行保留完整源码标记，避免失去编辑锚点。
 * 只隐藏解析树中明确识别的语法节点，未支持的扩展仍显示原文。
 */
function buildVisualDecorations(
  editor: EditorView,
  isSourceMode: () => boolean
): DecorationSet {
  if (isSourceMode()) return Decoration.none;

  const activeLine = editor.state.doc.lineAt(
    editor.state.selection.main.head
  ).number;
  const ranges: Range<Decoration>[] = [];
  syntaxTree(editor.state).iterate({
    from: editor.viewport.from,
    to: editor.viewport.to,
    enter(node) {
      const line = editor.state.doc.lineAt(
        Math.min(node.from, editor.state.doc.length)
      );
      const onActiveLine = line.number === activeLine;

      if (
        node.name.startsWith("ATXHeading") ||
        node.name.startsWith("SetextHeading")
      ) {
        const level = node.name.startsWith("ATXHeading")
          ? Number(node.name.slice("ATXHeading".length))
          : Number(node.name.slice("SetextHeading".length));
        ranges.push(
          Decoration.mark({
            class: `cm-md-heading cm-md-heading-${level}`,
          }).range(node.from, node.to)
        );
      } else if (node.name === "StrongEmphasis") {
        ranges.push(
          Decoration.mark({ class: "cm-md-strong" }).range(node.from, node.to)
        );
      } else if (node.name === "Emphasis") {
        ranges.push(
          Decoration.mark({ class: "cm-md-emphasis" }).range(node.from, node.to)
        );
      } else if (node.name === "InlineCode") {
        ranges.push(
          Decoration.mark({ class: "cm-md-inline-code" }).range(
            node.from,
            node.to
          )
        );
      } else if (node.name === "Link") {
        ranges.push(
          Decoration.mark({ class: "cm-md-link" }).range(node.from, node.to)
        );
      } else if (node.name === "Blockquote") {
        ranges.push(
          Decoration.mark({ class: "cm-md-blockquote" }).range(
            node.from,
            node.to
          )
        );
      } else if (node.name === "FencedCode") {
        ranges.push(
          Decoration.mark({ class: "cm-md-codeblock" }).range(
            node.from,
            node.to
          )
        );
      } else if (node.name === "TableCell") {
        const className =
          node.node.parent?.name === "TableHeader"
            ? "cm-md-table-cell cm-md-table-header-cell"
            : "cm-md-table-cell";
        ranges.push(
          Decoration.mark({ class: className }).range(node.from, node.to)
        );
      }

      if (onActiveLine) return;

      if (visualSyntaxMarks.has(node.name)) {
        ranges.push(Decoration.replace({}).range(node.from, node.to));
      } else if (node.name === "ListMark") {
        const text = editor.state.sliceDoc(node.from, node.to);
        const marker = /^\d/.test(text) ? `${text} ` : "• ";
        ranges.push(
          Decoration.replace({
            widget: new MarkdownMarkerWidget(marker),
          }).range(node.from, node.to)
        );
      } else if (node.name === "TaskMarker") {
        const marker = editor.state.sliceDoc(node.from, node.to);
        ranges.push(
          Decoration.replace({
            widget: new TaskCheckboxWidget(
              editor,
              node.from,
              /^\[[xX]\]$/.test(marker)
            ),
          }).range(node.from, node.to)
        );
      } else if (node.name === "TableDelimiter") {
        const marker = editor.state.sliceDoc(node.from, node.to);
        if (marker.includes("-") || marker === "|") {
          ranges.push(Decoration.replace({}).range(node.from, node.to));
        }
      } else if (
        node.name === "LinkMark" ||
        (node.name === "URL" &&
          (node.node.parent?.name === "Link" ||
            node.node.parent?.name === "Image"))
      ) {
        // 图片没有可靠的编辑器侧资源解析，保留完整图片语法以免隐藏来源。
        if (node.node.parent?.name !== "Image") {
          ranges.push(Decoration.replace({}).range(node.from, node.to));
        }
      }
    },
  });

  ranges.sort((left, right) => left.from - right.from || left.to - right.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const range of ranges) builder.add(range.from, range.to, range.value);
  return builder.finish();
}

function visualFormatting(isSourceMode: () => boolean): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(editor: EditorView) {
        this.decorations = buildVisualDecorations(editor, isSourceMode);
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = buildVisualDecorations(update.view, isSourceMode);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations }
  );
}

// 基础主题：把 CM 外观接到应用的 CSS 变量（跟随阅读设置）
const editorBaseTheme = EditorView.theme({
  "&": {
    height: "100%",
    // 跟随阅读区自定义背景（未设置时 --reader-bg 自动回落到 --bg，#44）
    backgroundColor: "var(--reader-bg, var(--bg))",
    color: "var(--fg)",
  },
  ".cm-scroller": {
    fontFamily:
      'var(--editor-font-family, ui-monospace, SFMono-Regular, "JetBrains Mono", "Cascadia Code", Consolas, monospace)',
    fontSize: "var(--editor-font-size, 14px)",
    lineHeight: "1.65",
  },
  ".cm-content": {
    padding: "24px 0 80px",
  },
  ".cm-line": {
    padding: "0 16px",
  },
  ".cm-gutters": {
    backgroundColor: "var(--editor-gutter-bg, var(--bg-toolbar))",
    color: "var(--fg-muted)",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLine": {
    backgroundColor: "var(--editor-active-line-bg, rgba(0, 0, 0, 0.03))",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--bg-active)",
    color: "var(--link)",
  },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "var(--editor-selection-bg, rgba(9, 105, 218, 0.3))",
  },
  ".cm-search": {
    backgroundColor: "var(--bg-toolbar)",
    color: "var(--fg)",
    borderTop: "1px solid var(--border)",
  },
  ".cm-search input": {
    backgroundColor: "var(--bg)",
    color: "var(--fg)",
    border: "1px solid var(--border)",
    borderRadius: "4px",
    outline: "none",
  },
  ".cm-search button": {
    backgroundColor: "var(--bg-btn)",
    color: "var(--fg)",
    border: "1px solid var(--border)",
    borderRadius: "4px",
    cursor: "pointer",
  },
  ".cm-search button:hover": {
    backgroundColor: "var(--bg-btn-hover)",
  },
});

/** 主题扩展：暗色叠加 oneDark，亮色只用接 CSS 变量的基础主题。 */
function themeExtension(): Extension {
  return props.theme === "dark"
    ? [oneDark, editorBaseTheme]
    : [editorBaseTheme];
}

function editableExtension() {
  return EditorView.editable.of(!props.readonly);
}

/** 查询指纹：搜索面板开合 + 查询参数 + 文档长度的组合，用于跳过无谓重算。 */
function searchKey(): string {
  if (!view) return "";
  if (!searchPanelOpen(view.state)) return "closed";
  const query = getSearchQuery(view.state);
  return JSON.stringify({
    search: query.search,
    caseSensitive: query.caseSensitive,
    literal: query.literal,
    regexp: query.regexp,
    wholeWord: query.wholeWord,
    valid: query.valid,
    docLength: view.state.doc.length,
  });
}

/**
 * 重算查找计数器（x/y）：全量遍历匹配游标统计 total；current 取与选区
 * 完全重合的匹配，否则退而取选区之后的第一个匹配。CM 面板没有提供
 * 这个信息，只能自己扫。
 */
function updateSearchCounter() {
  if (!view || !searchPanelOpen(view.state)) {
    lastSearchKey = "closed";
    searchCounter.value = { visible: false, current: 0, total: 0 };
    return;
  }
  const key = searchKey();
  lastSearchKey = key;
  const query = getSearchQuery(view.state);
  if (!query.valid || !query.search) {
    searchCounter.value = { visible: true, current: 0, total: 0 };
    return;
  }
  const selection = view.state.selection.main;
  const cursor = query.getCursor(view.state, 0, view.state.doc.length);
  let total = 0;
  let current = 0;
  let firstAfterSelection = 0;
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    total += 1;
    const match = next.value;
    if (match.from === selection.from && match.to === selection.to)
      current = total;
    if (!firstAfterSelection && match.from >= selection.from)
      firstAfterSelection = total;
  }
  if (!current) current = firstAfterSelection || (total ? 1 : 0);
  searchCounter.value = {
    visible: true,
    current,
    total,
  };
}

/** 80ms 防抖更新计数器；指纹没变且有选区时跳过（输入/移动光标场景）。 */
function scheduleSearchCounterUpdate(force = false) {
  if (!view) return;
  if (!force) {
    const nextKey = searchKey();
    if (nextKey === lastSearchKey && !view.state.selection.main.empty) return;
  }
  if (searchCounterTimer !== null) window.clearTimeout(searchCounterTimer);
  searchCounterTimer = window.setTimeout(() => {
    searchCounterTimer = null;
    updateSearchCounter();
  }, 80);
}

/** 打开查找面板后把焦点移到搜索输入框（CM 默认不聚焦）。 */
function focusSearchInput() {
  if (!view) return;
  window.requestAnimationFrame(() => {
    const root = view?.dom.parentElement ?? host.value;
    const input = root?.querySelector<HTMLInputElement>(
      '.cm-search [main-field="true"], .cm-search input[name="search"], .cm-search input'
    );
    input?.focus();
    input?.select();
    updateSearchCounter();
  });
}

/**
 * 构建格式化快捷键表（加粗/斜体/高亮/下划线/行内代码 + 模式切换/查找/替换）。
 * 绑定来自 useShortcuts（用户可在设置里改），Prec.highest 保证压过
 * basicSetup 自带的默认键；已停用的快捷键不注册，让按键回落到编辑器默认行为。
 */
function buildKeymap() {
  const actions: { id: string; run: () => boolean }[] = [
    {
      id: "highlight",
      run: () => wrapSelection("<mark>", "</mark>"),
    },
    { id: "bold", run: () => wrapSelection("**") },
    { id: "italic", run: () => wrapSelection("*") },
    { id: "underline", run: () => wrapSelection("<u>", "</u>") },
    { id: "inline-code", run: () => wrapSelection("`") },
    {
      id: "toggle-mode",
      run: () => {
        emit("toggle-mode");
        return true;
      },
    },
    {
      id: "find",
      run: () => {
        openSearch();
        return true;
      },
    },
    {
      id: "replace",
      run: () => {
        openReplace();
        return true;
      },
    },
  ];
  return Prec.highest(
    keymap.of(
      actions
        .filter((a) => isEnabled(a.id))
        .map((a) => ({ key: toCodeMirror(getBinding(a.id)), run: a.run }))
    )
  );
}

/** 创建 CodeMirror 实例（挂载时一次）。updateListener 负责内容同步与计数器调度。 */
function createEditor() {
  if (!host.value) return;
  view = new EditorView({
    parent: host.value,
    state: EditorState.create({
      doc: props.modelValue,
      extensions: [
        basicSetup,
        drawSelection(),
        markdown({ base: markdownLanguage }),
        visualModeCompartment.of(visualFormatting(() => sourceMode.value)),
        search({ top: true }),
        replacePanelTheme,
        keymapCompartment.of(buildKeymap()),
        keymap.of([indentWithTab, ...searchKeymap]),
        themeCompartment.of(themeExtension()),
        editableCompartment.of(editableExtension()),
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            emit("update:modelValue", update.state.doc.toString());
          }
          if (update.docChanged || update.selectionSet) {
            syncHeading();
          }
          if (
            update.docChanged ||
            update.selectionSet ||
            update.transactions.length
          ) {
            scheduleSearchCounterUpdate(
              update.docChanged || update.selectionSet
            );
          }
        }),
      ],
    }),
  });
  view.scrollDOM.addEventListener("scroll", onEditorScroll, { passive: true });
  emit("ready");
  updateSearchCounter();
  syncHeading();
  emit("scroll-line", getTopVisibleLine());
}

/** 整体替换文档内容（外部 modelValue 变化时；会触发改动事件回流）。 */
function replaceDoc(value: string) {
  if (!view) return;
  view.dispatch({
    changes: {
      from: 0,
      to: view.state.doc.length,
      insert: value,
    },
  });
  emit("scroll-line", getTopVisibleLine());
}

/**
 * 用前后缀包裹所有选区（格式化快捷键的核心）。多选区逐个处理并
 * 累计偏移量修正后续位置；空选区退化为光标插入前后缀。
 */
function wrapSelection(prefix: string, suffix = prefix) {
  if (!view) return false;
  const state = view.state;
  const changes: ChangeSpec[] = [];
  const ranges: SelectionRange[] = [];
  let offset = 0;
  for (const range of state.selection.ranges) {
    const selected = state.sliceDoc(range.from, range.to);
    const insert = `${prefix}${selected}${suffix}`;
    changes.push({ from: range.from, to: range.to, insert });
    const from = range.from + offset + prefix.length;
    const to = from + selected.length;
    ranges.push(
      selected ? EditorSelection.range(from, to) : EditorSelection.cursor(from)
    );
    offset += prefix.length + suffix.length;
  }
  view.dispatch({
    changes,
    selection: EditorSelection.create(ranges),
    scrollIntoView: true,
    userEvent: "input",
  });
  view.focus();
  return true;
}

/* ---- 格式化工具栏 ---- */

/** 当前选区覆盖的行（空选区 = 光标所在行）。 */
function selectedLines(): { from: number; to: number; text: string }[] {
  if (!view) return [];
  const doc = view.state.doc;
  const sel = view.state.selection.main;
  const start = doc.lineAt(sel.from).number;
  const end = doc.lineAt(sel.to).number;
  const lines: { from: number; to: number; text: string }[] = [];
  for (let n = start; n <= end; n++) lines.push(doc.line(n));
  return lines;
}

/** 选区首行的标题级别（0=正文），供下拉回显。 */
function readHeadingLevel(): number {
  if (!view) return 0;
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const m = /^(#{1,6})\s+/.exec(line.text);
  return m ? m[1].length : 0;
}

function syncHeading() {
  currentHeading.value = readHeadingLevel();
  if (view) {
    canUndo.value = undoDepth(view.state) > 0;
    canRedo.value = redoDepth(view.state) > 0;
  } else {
    canUndo.value = false;
    canRedo.value = false;
  }
}

function doUndo() {
  if (!view) return;
  undo(view);
  view.focus();
}

function doRedo() {
  if (!view) return;
  redo(view);
  view.focus();
}

/**
 * 设置标题级别（0=正文）。作用于选区覆盖的所有行；若所有行已经是目标
 * 级别则整体取消（下拉再选同一级别 = 切回正文），否则统一设置。
 */
function applyHeading(level: number) {
  if (!view) return;
  const lines = selectedLines();
  const allMatch = lines.every((line) => {
    const m = /^(#{1,6})\s+/.exec(line.text);
    return (m ? m[1].length : 0) === level;
  });
  const target = allMatch ? 0 : level;
  const changes: ChangeSpec[] = lines.map((line) => {
    const body = line.text.replace(/^#{1,6}\s+/, "");
    return {
      from: line.from,
      to: line.to,
      insert: target > 0 ? "#".repeat(target) + " " + body : body,
    };
  });
  view.dispatch({ changes, userEvent: "input" });
  view.focus();
}

function onHeadingChange(e: Event) {
  applyHeading(Number((e.target as HTMLSelectElement).value));
}

/** 目标类型前缀（判断“是否已经是该类型”用）。 */
function linePrefixRegex(
  kind: "bullet" | "ordered" | "task" | "quote"
): RegExp {
  if (kind === "quote") return /^(\s*)>\s?/;
  if (kind === "task") return /^(\s*)[-*+]\s+\[[ xX]\]\s+/;
  if (kind === "bullet") return /^(\s*)[-*+]\s+(?!\[[ xX]\]\s+)/;
  return /^(\s*)\d+\.\s+/;
}

/** 剥离前缀用：列表三种类型互相转换，引用只去引用标记。 */
function stripPrefixRegex(
  kind: "bullet" | "ordered" | "task" | "quote"
): RegExp {
  if (kind === "quote") return /^(\s*)>\s?/;
  return /^(\s*)(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/;
}

/**
 * 列表/引用前缀切换：所有行都已带目标前缀则移除，否则统一添加；
 * 有序列表按行重新编号，缩进保留。
 */
function toggleLinePrefix(kind: "bullet" | "ordered" | "task" | "quote") {
  if (!view) return;
  const lines = selectedLines();
  const sameRe = linePrefixRegex(kind);
  const stripRe = stripPrefixRegex(kind);
  const allMatch = lines.every((line) => sameRe.test(line.text));
  let counter = 1;
  const changes: ChangeSpec[] = lines.map((line) => {
    const stripped = line.text.replace(stripRe, "$1");
    if (allMatch) return { from: line.from, to: line.to, insert: stripped };
    const indent = /^(\s*)/.exec(stripped)?.[1] ?? "";
    const body = stripped.slice(indent.length);
    let prefix = "> ";
    if (kind === "bullet") prefix = "- ";
    else if (kind === "task") prefix = "- [ ] ";
    else if (kind === "ordered") prefix = `${counter++}. `;
    return { from: line.from, to: line.to, insert: indent + prefix + body };
  });
  view.dispatch({ changes, userEvent: "input" });
  view.focus();
}

/** 插入 Markdown 链接：识别选中 URL 或选中文本，自动定位光标。 */
function insertLink() {
  if (!view) return;
  const sel = view.state.selection.main;
  const text = view.state.sliceDoc(sel.from, sel.to);
  if (/^https?:\/\/\S+$/i.test(text.trim())) {
    const insert = `[](${text.trim()})`;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.cursor(sel.from + 1),
      userEvent: "input",
    });
  } else if (text) {
    const placeholder = "https://";
    const insert = `[${text}](${placeholder})`;
    const urlStart = sel.from + text.length + 3;
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.range(urlStart, urlStart + placeholder.length),
      userEvent: "input",
    });
  } else {
    const insert = "[](https://)";
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert },
      selection: EditorSelection.cursor(sel.from + 1),
      userEvent: "input",
    });
  }
  view.focus();
}

/** 插入 3 列 × 2 行 GFM 表格模板并把光标放到首列标题内。 */
function insertTable() {
  if (!view) return;
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  const col = t("format.tableHeader");
  const h1 = `${col} 1`;
  const table = `| ${h1} | ${col} 2 | ${col} 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |`;
  if (!line.text.trim()) {
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: table },
      selection: EditorSelection.range(line.from + 2, line.from + 2 + h1.length),
      userEvent: "input",
    });
  } else {
    const prefix = "\n\n";
    const start = line.to + prefix.length + 2;
    view.dispatch({
      changes: { from: line.to, insert: prefix + table },
      selection: EditorSelection.range(start, start + h1.length),
      userEvent: "input",
    });
  }
  view.focus();
}

/** 代码块：有选区则包裹，无选区插入空块并把光标放到中间行。 */
function wrapCodeBlock() {
  if (!view) return;
  const sel = view.state.selection.main;
  if (sel.empty) {
    view.dispatch({
      changes: { from: sel.from, insert: "```\n\n```" },
      selection: EditorSelection.cursor(sel.from + 4),
      userEvent: "input",
    });
  } else {
    const text = view.state.sliceDoc(sel.from, sel.to);
    view.dispatch({
      changes: {
        from: sel.from,
        to: sel.to,
        insert: "```\n" + text + "\n```",
      },
      selection: EditorSelection.range(
        sel.from + 4,
        sel.from + 4 + text.length
      ),
      userEvent: "input",
    });
  }
  view.focus();
}

/** 分割线：空行直接填 ---，否则在当前行后另起一段插入。 */
function insertHorizontalRule() {
  if (!view) return;
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  if (!line.text.trim()) {
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: "---" },
      userEvent: "input",
    });
  } else {
    view.dispatch({
      changes: { from: line.to, insert: "\n\n---" },
      userEvent: "input",
    });
  }
  view.focus();
}

/** 工具栏按钮 tooltip：文案 + 快捷键（快捷键被停用时不显示提示）。 */
function formatTitle(id: string, key: string): string {
  const label = t(`format.${key}`);
  return isEnabled(id) ? `${label} (${formatBinding(getBinding(id))})` : label;
}
function getTopVisibleLine(): number {
  if (!view) return 1;
  const scroller = view.scrollDOM;
  const block = view.lineBlockAtHeight(scroller.scrollTop);
  return view.state.doc.lineAt(block.from).number;
}

// 编辑区滚动 → rAF 节流上报顶部可见行（编辑态大纲高亮用）
let scrollRaf = 0;
function onEditorScroll() {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    emit("scroll-line", getTopVisibleLine());
  });
}

/** 滚动到指定行并把光标放到行首（预览→编辑切换时的对位）。 */
function scrollToLine(line: number) {
  if (!view) return;
  const target = Math.min(Math.max(1, line), view.state.doc.lines);
  const pos = view.state.doc.line(target).from;
  view.dispatch({
    selection: { anchor: pos },
    effects: EditorView.scrollIntoView(pos, { y: "start" }),
  });
  view.focus();
}

// ---- 对外暴露的接口（App.vue 键盘分发使用）----

function focus() {
  view?.focus();
}

function openSearch() {
  if (!view) return;
  openSearchPanel(view);
  focusSearchInput();
}

/** 打开替换（CM 的搜索面板本身就含替换字段，等价于 openSearch）。 */
function openReplace() {
  openSearch();
}

function goToLine() {
  if (!view) return;
  gotoLine(view);
}

// ---- 粘贴图片：落盘到文档同目录 images/ 并插入相对链接 ----

/** 时间戳文件名：paste-YYYYMMDD-HHmmss.ext，避免重名覆盖。 */
function formatTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** 图片存放目录：当前文档所在目录下的 images/。 */
function getImageDir(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const i = normalized.lastIndexOf("/");
  const baseDir = i < 0 ? "" : normalized.slice(0, i);
  return baseDir ? `${baseDir}/images` : "images";
}

/** 粘贴拦截：剪贴板里有图片就落盘插入，替代默认的（无意义）粘贴行为。 */
function handlePaste(e: ClipboardEvent) {
  if (!props.currentFile || !view) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        const pos = view.state.selection.main.from;
        void insertPastedImage(file, pos);
        return;
      }
    }
  }
}

async function insertPastedImage(file: File, pos: number) {
  if (!view) return;
  try {
    const ext = file.type
      ? (file.type.split("/")[1] || "png").toLowerCase()
      : "png";
    const fileName = `paste-${formatTimestamp(new Date())}.${ext}`;
    const imageDir = getImageDir(props.currentFile || "");
    await mkdir(imageDir, { recursive: true });
    const bytes = new Uint8Array(await file.arrayBuffer());
    await writeFile(`${imageDir}/${fileName}`, bytes);
    // 插入相对路径链接（渲染时 useLinkRewriter 会按文档目录解析）
    const markdown = `![](images/${fileName})\n`;
    view.dispatch({
      changes: { from: pos, insert: markdown },
      selection: { anchor: pos + markdown.length },
    });
    view.focus();
  } catch (err) {
    console.error("paste image failed", err);
  }
}

onMounted(() => {
  createEditor();
  // capture 阶段拦截 paste，赶在 CM 默认处理之前
  host.value?.addEventListener("paste", handlePaste, true);
});

onBeforeUnmount(() => {
  host.value?.removeEventListener("paste", handlePaste, true);
  if (scrollRaf) window.cancelAnimationFrame(scrollRaf);
  scrollRaf = 0;
  view?.scrollDOM.removeEventListener("scroll", onEditorScroll);
  view?.destroy();
  view = null;
  if (searchCounterTimer !== null) {
    window.clearTimeout(searchCounterTimer);
    searchCounterTimer = null;
  }
});

// 外部内容变化 → 替换文档（仅当与当前文档不同，避免光标跳动）
watch(
  () => props.modelValue,
  (value) => {
    if (!view || value === view.state.doc.toString()) return;
    replaceDoc(value);
  }
);

// 主题/只读/快捷键绑定变化 → Compartment 热重配（不重建编辑器）
watch(
  () => props.theme,
  () => {
    view?.dispatch({ effects: themeCompartment.reconfigure(themeExtension()) });
  }
);

watch(
  () => props.readonly,
  () => {
    view?.dispatch({
      effects: editableCompartment.reconfigure(editableExtension()),
    });
  }
);

watch(sourceMode, () => {
  view?.dispatch({
    effects: visualModeCompartment.reconfigure(
      visualFormatting(() => sourceMode.value)
    ),
  });
});

// 快捷键绑定/启停变化 → Compartment 热重配（不重建编辑器）
watch(
  [overrides, disabled],
  () => {
    view?.dispatch({ effects: keymapCompartment.reconfigure(buildKeymap()) });
  },
  { deep: true }
);

defineExpose({
  focus,
  openSearch,
  openReplace,
  goToLine,
  getTopVisibleLine,
  scrollToLine,
});
</script>

<template>
  <div
    class="markdown-editor-shell"
    :class="{
      'has-toolbar': showToolbar !== false && !readonly,
      'visual-mode': !sourceMode,
      'source-mode': sourceMode,
    }"
  >
    <!-- 格式化工具栏：仅编辑模式显示，阅读设置里可关闭 -->
    <div v-if="showToolbar !== false && !readonly" class="format-toolbar">
      <button
        type="button"
        class="fmt-btn fmt-view-toggle"
        :class="{ active: !sourceMode }"
        :title="t(sourceMode ? 'format.visualMode' : 'format.sourceMode')"
        @mousedown.prevent
        @click="sourceMode = !sourceMode"
      >
        <ToolIcon :name="sourceMode ? 'sourceMode' : 'visualMode'" />
        {{ t(sourceMode ? "format.sourceMode" : "format.visualMode") }}
      </button>
      <span class="fmt-sep"></span>
      <button
        type="button"
        class="fmt-btn"
        :disabled="!canUndo"
        :aria-label="t('format.undo')"
        :title="t('format.undo') + ' (Ctrl+Z)'"
        @mousedown.prevent
        @click="doUndo"
      >
        <ToolIcon name="undo" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :disabled="!canRedo"
        :aria-label="t('format.redo')"
        :title="t('format.redo') + ' (Ctrl+Y)'"
        @mousedown.prevent
        @click="doRedo"
      >
        <ToolIcon name="redo" />
      </button>
      <span class="fmt-sep"></span>
      <select
        class="fmt-heading"
        :value="currentHeading"
        :aria-label="t('format.heading')"
        :title="t('format.heading')"
        @change="onHeadingChange"
      >
        <option :value="0">{{ t("format.paragraph") }}</option>
        <option v-for="lvl in 6" :key="lvl" :value="lvl">H{{ lvl }}</option>
      </select>
      <span class="fmt-sep"></span>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.bold')"
        :title="formatTitle('bold', 'bold')"
        @mousedown.prevent
        @click="wrapSelection('**')"
      >
        <ToolIcon name="bold" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.italic')"
        :title="formatTitle('italic', 'italic')"
        @mousedown.prevent
        @click="wrapSelection('*')"
      >
        <ToolIcon name="italic" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.underline')"
        :title="formatTitle('underline', 'underline')"
        @mousedown.prevent
        @click="wrapSelection('<u>', '</u>')"
      >
        <ToolIcon name="underline" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.strikethrough')"
        :title="t('format.strikethrough')"
        @mousedown.prevent
        @click="wrapSelection('~~')"
      >
        <ToolIcon name="strikethrough" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.highlight')"
        :title="formatTitle('highlight', 'highlight')"
        @mousedown.prevent
        @click="wrapSelection('<mark>', '</mark>')"
      >
        <ToolIcon name="highlight" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.inlineCode')"
        :title="formatTitle('inline-code', 'inlineCode')"
        @mousedown.prevent
        @click="wrapSelection('`')"
      >
        <ToolIcon name="inlineCode" />
      </button>
      <span class="fmt-sep"></span>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.bulletList')"
        :title="t('format.bulletList')"
        @mousedown.prevent
        @click="toggleLinePrefix('bullet')"
      >
        <ToolIcon name="bulletList" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.orderedList')"
        :title="t('format.orderedList')"
        @mousedown.prevent
        @click="toggleLinePrefix('ordered')"
      >
        <ToolIcon name="orderedList" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.taskList')"
        :title="t('format.taskList')"
        @mousedown.prevent
        @click="toggleLinePrefix('task')"
      >
        <ToolIcon name="taskList" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.quote')"
        :title="t('format.quote')"
        @mousedown.prevent
        @click="toggleLinePrefix('quote')"
      >
        <ToolIcon name="quote" />
      </button>
      <span class="fmt-sep"></span>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.link')"
        :title="t('format.link')"
        @mousedown.prevent
        @click="insertLink()"
      >
        <ToolIcon name="link" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.table')"
        :title="t('format.table')"
        @mousedown.prevent
        @click="insertTable()"
      >
        <ToolIcon name="table" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.codeBlock')"
        :title="t('format.codeBlock')"
        @mousedown.prevent
        @click="wrapCodeBlock()"
      >
        <ToolIcon name="codeBlock" />
      </button>
      <button
        type="button"
        class="fmt-btn"
        :aria-label="t('format.horizontalRule')"
        :title="t('format.horizontalRule')"
        @mousedown.prevent
        @click="insertHorizontalRule()"
      >
        <ToolIcon name="horizontalRule" />
      </button>
    </div>
    <!-- CodeMirror 挂载宿主 -->
    <div ref="host" class="markdown-editor"></div>
    <!-- 查找计数器浮层（面板打开且查询有效时显示） -->
    <div v-if="searchCounter.visible" class="editor-find-counter">
      {{ searchCounter.current }}/{{ searchCounter.total }}
    </div>
  </div>
</template>

<style scoped>
.markdown-editor-shell {
  position: relative;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.format-toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-toolbar);
  overflow-x: auto;
  white-space: nowrap;
  user-select: none;
  scrollbar-width: thin;
}
.fmt-heading {
  flex: 0 0 auto;
  height: 28px;
  font-size: 12px;
  padding: 2px 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-btn);
  color: var(--fg);
  cursor: pointer;
}
.fmt-btn {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 28px;
  height: 28px;
  font-size: 12px;
  line-height: 1;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--fg);
  cursor: pointer;
  white-space: nowrap;
}
.fmt-btn:hover:not(:disabled) {
  background: var(--bg-btn-hover);
  border-color: transparent;
}
.fmt-btn:disabled {
  opacity: 0.36;
  cursor: default;
}
.fmt-sep {
  flex: 0 0 auto;
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--border);
}
.markdown-editor {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}
.fmt-btn:focus-visible,
.fmt-heading:focus-visible {
  outline: 2px solid var(--link);
  outline-offset: 1px;
}
.fmt-view-toggle {
  width: auto;
  padding-inline: 7px;
}
.fmt-view-toggle.active {
  background: var(--bg-active);
  border-color: var(--border);
}
.visual-mode :deep(.cm-scroller) {
  font-family: var(--reader-font-family, inherit);
  font-size: var(--reader-font-size, 16px);
  line-height: var(--reader-line-height, 1.75);
}
.visual-mode :deep(.cm-content) {
  max-width: var(--reader-max-width, 900px);
  margin: 0 auto;
  padding: 32px 48px 80px;
}
.visual-mode :deep(.cm-line) {
  padding: 0;
}
.visual-mode :deep(.cm-gutters) {
  display: none;
}
.visual-mode :deep(.cm-md-heading-1) {
  font-size: 2em;
  font-weight: 700;
}
.visual-mode :deep(.cm-md-heading-2) {
  font-size: 1.6em;
  font-weight: 700;
}
.visual-mode :deep(.cm-md-heading-3) {
  font-size: 1.3em;
  font-weight: 650;
}
.visual-mode :deep(.cm-md-heading-4),
.visual-mode :deep(.cm-md-heading-5),
.visual-mode :deep(.cm-md-heading-6) {
  font-size: 1.1em;
  font-weight: 650;
}
.visual-mode :deep(.cm-md-strong) {
  font-weight: 700;
}
.visual-mode :deep(.cm-md-emphasis) {
  font-style: italic;
}
.visual-mode :deep(.cm-md-inline-code) {
  padding: 0.08em 0.35em;
  border-radius: 4px;
  background: var(--bg-toolbar);
  font-family: var(--editor-font-family, monospace);
  font-size: 0.92em;
}
.visual-mode :deep(.cm-md-link) {
  color: var(--link);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.visual-mode :deep(.cm-md-list-marker) {
  color: var(--fg-muted);
}
.visual-mode :deep(.cm-md-blockquote) {
  padding-left: 12px;
  border-left: 3px solid var(--border);
  color: var(--fg-muted);
}
.visual-mode :deep(.cm-md-codeblock) {
  border-radius: 4px;
  background: var(--bg-toolbar);
  font-family: var(--editor-font-family, monospace);
  font-size: 0.92em;
}
.visual-mode :deep(.cm-md-task-checkbox) {
  margin: 0 0.45em 0 0;
  vertical-align: -0.08em;
  accent-color: var(--link);
}
.visual-mode :deep(.cm-md-table-cell) {
  display: inline-block;
  min-width: 100px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  margin-left: -1px;
}
.visual-mode :deep(.cm-md-table-header-cell) {
  background: var(--bg-toolbar);
  font-weight: 700;
}
/* 工具栏占位后，CM 顶部搜索面板下移，计数器同步偏移 */
.has-toolbar .editor-find-counter {
  top: 92px;
}
.editor-find-counter {
  position: absolute;
  top: 58px;
  right: 16px;
  z-index: 8;
  min-width: 44px;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-toolbar);
  color: var(--fg-muted);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
  font-size: 12px;
  text-align: center;
  pointer-events: none;
}
</style>
