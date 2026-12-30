import { isObject } from "lodash";
import {
  Column,
  SheetColumn,
  SheetConfig,
  SheetDefinition,
} from "../interfaces";

interface ResolvedSheet {
  name: string;
  columns: Column[];
}

interface ResolvedSheetDefinition extends ResolvedSheet {
  rawName: string;
  value?: any;
}

interface GroupedSheet<T> {
  name: string;
  value: any;
  columns: Column[];
  rows: T[];
}

const MAX_SHEET_NAME_LENGTH = 31;
const INVALID_SHEET_NAME_CHARS = /[\\/?*[\]:]/g;
const EMPTY_GROUP_SHEET_NAME = "未分组";
const ROW_ID_HEADER = "__row_id__";

const normalizeSheetName = (rawName: string, fallback: string): string => {
  const sanitized = String(rawName ?? "")
    .replace(INVALID_SHEET_NAME_CHARS, "_")
    .replace(/^'+|'+$/g, "")
    .trim();
  const base = sanitized || fallback;
  return base.slice(0, MAX_SHEET_NAME_LENGTH);
};

const ensureUniqueSheetName = (
  rawName: string,
  usedNames: Set<string>,
  fallback: string
): string => {
  const base = normalizeSheetName(rawName, fallback);
  let name = base;
  let suffix = 1;
  while (usedNames.has(name.toLowerCase())) {
    const suffixText = `_${suffix++}`;
    name = `${base.slice(
      0,
      MAX_SHEET_NAME_LENGTH - suffixText.length
    )}${suffixText}`;
  }
  usedNames.add(name.toLowerCase());
  return name;
};

const getColumnLetter = (index: number): string => {
  let result = "";
  let current = index;
  while (current >= 0) {
    result = String.fromCharCode((current % 26) + 65) + result;
    current = Math.floor(current / 26) - 1;
  }
  return result;
};

// 显式 sheet 模式下各 sheet 的行可能不是一一对齐的，追加隐藏行标识列便于导入时重新关联
const appendRowIdColumn = (
  worksheet: any,
  columnCount: number,
  rowCount: number,
  XLSXUtils: any
): void => {
  if (!worksheet || typeof worksheet !== "object") {
    return;
  }
  const columnLetter = getColumnLetter(columnCount);
  worksheet[`${columnLetter}1`] = { t: "s", v: ROW_ID_HEADER };
  for (let index = 0; index < rowCount; index++) {
    worksheet[`${columnLetter}${index + 2}`] = { t: "n", v: index + 1 };
  }
  if (
    worksheet["!ref"] &&
    typeof XLSXUtils.decode_range === "function" &&
    typeof XLSXUtils.encode_range === "function"
  ) {
    const range = XLSXUtils.decode_range(worksheet["!ref"]);
    range.e.c = Math.max(range.e.c, columnCount);
    range.e.r = Math.max(range.e.r, rowCount);
    worksheet["!ref"] = XLSXUtils.encode_range(range);
  }
  const cols = Array.isArray(worksheet["!cols"]) ? worksheet["!cols"] : [];
  while (cols.length <= columnCount) {
    cols.push({});
  }
  cols[columnCount] = { ...cols[columnCount], hidden: true };
  worksheet["!cols"] = cols;
};

type SheetConfigInput = SheetConfig | { sheetConfig?: SheetConfigInput };

const normalizeSheetConfig = (
  sheetConfig?: SheetConfigInput
): SheetConfig | undefined => {
  if (!sheetConfig || typeof sheetConfig !== "object") {
    return undefined;
  }
  const directConfig = sheetConfig as SheetConfig;
  const hasGroupBy =
    typeof directConfig.groupBy === "string" &&
    directConfig.groupBy.trim().length > 0;
  const hasSheets =
    Array.isArray(directConfig.sheets) && directConfig.sheets.length > 0;
  if (hasGroupBy || hasSheets) {
    return directConfig;
  }
  const nestedConfig = (sheetConfig as { sheetConfig?: SheetConfigInput })
    .sheetConfig;
  return nestedConfig ? normalizeSheetConfig(nestedConfig) : undefined;
};

const matchesFilterValue = (actual: any, expected: any): boolean => {
  if (Array.isArray(expected)) {
    return expected.some((item) => matchesFilterValue(actual, item));
  }
  if (Array.isArray(actual)) {
    return actual.some((item) => matchesFilterValue(item, expected));
  }
  if (actual === null || actual === undefined) {
    return expected === null || expected === undefined;
  }
  return String(actual) === String(expected);
};

const getColumnOptions = (column?: Column): any[] => {
  if (!column || column.type !== "select") {
    return [];
  }
  let options = (column.props as Record<string, any> | undefined)?.options;
  if (typeof options === "function") {
    try {
      options = options({}, 0);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(options)) {
    return [];
  }
  return (Array.isArray(options[0]) ? options : [options]).flat();
};

const getOptionValue = (option: any): any =>
  isObject(option) ? (option as any).value : option;

const getOptionLabel = (option: any): string => {
  if (
    isObject(option) &&
    (option as any).label !== undefined &&
    (option as any).label !== null
  ) {
    return String((option as any).label);
  }
  return String(getOptionValue(option) ?? "");
};

const getGroupDisplayName = (
  column: Column | undefined,
  value: any
): string => {
  if (value === undefined || value === null || value === "") {
    return EMPTY_GROUP_SHEET_NAME;
  }
  const matched = getColumnOptions(column).find(
    (option) => String(getOptionValue(option)) === String(value)
  );
  return matched !== undefined ? getOptionLabel(matched) : String(value);
};

const resolveSheetColumn = (
  columns: Column[],
  item: SheetColumn
): Column | undefined => {
  const config = typeof item === "string" ? { name: item } : item;
  if (!config || !config.name) {
    return undefined;
  }
  const source = columns.find((col) => col.name === config.name);
  if (!source) {
    return undefined;
  }
  if (config.label === undefined || config.label === source.label) {
    return source;
  }
  return { ...source, label: config.label };
};

const selectSheetColumns = (
  columns: Column[],
  names?: SheetColumn[]
): Column[] => {
  if (!Array.isArray(names) || names.length === 0) {
    return columns;
  }
  const selected = names
    .map((item) => resolveSheetColumn(columns, item))
    .filter((col): col is Column => !!col);
  return selected.length > 0 ? selected : columns;
};

const resolveExplicitSheets = (
  columns: Column[],
  definitions: SheetDefinition[]
): ResolvedSheetDefinition[] => {
  const usedNames = new Set<string>();
  return definitions.map((definition, index) => ({
    rawName: definition.name,
    name: ensureUniqueSheetName(
      definition.name,
      usedNames,
      `Sheet${index + 1}`
    ),
    columns: selectSheetColumns(columns, definition.columns),
    value: definition.value,
  }));
};

const getDefinitionGroupValues = (
  definition: ResolvedSheetDefinition | undefined
): any[] | undefined => {
  if (!definition || definition.value === undefined) {
    return undefined;
  }
  const values = Array.isArray(definition.value)
    ? definition.value
    : [definition.value];
  return values.length > 0 ? values : undefined;
};

interface RawGroup<T> {
  key: string;
  name: string;
  value: any;
  rows: { row: T; index: number }[];
}

/**
 * 按 groupBy 列的值分组拆分 sheet；
 * 若 sheets 中声明了对应的分组值（value 支持单个值或值数组，数组可将多个不同的值归入同一个 sheet）或同名 sheet，
 * 则使用其名称和列配置，未命中的分组值自动生成 sheet
 */
const splitRowsByGroup = <T,>(
  rows: T[],
  columns: Column[],
  groupBy: string,
  definitions: ResolvedSheetDefinition[] | undefined,
  getField: (row: T, field: string) => any
): GroupedSheet<T>[] => {
  const groupColumn = columns.find((col) => col.name === groupBy);
  const rawGroups = new Map<string, RawGroup<T>>();

  rows.forEach((row, index) => {
    const value = getField(row, groupBy);
    const key =
      value === undefined || value === null || value === ""
        ? "__EMPTY__"
        : Array.isArray(value)
        ? value.map(String).join("|")
        : String(value);
    let group = rawGroups.get(key);
    if (!group) {
      const displayName =
        value === undefined || value === null || value === ""
          ? EMPTY_GROUP_SHEET_NAME
          : Array.isArray(value)
          ? value
              .map((item) => getGroupDisplayName(groupColumn, item))
              .join(",")
          : getGroupDisplayName(groupColumn, value);
      group = {
        key,
        name: displayName,
        value,
        rows: [],
      };
      rawGroups.set(key, group);
    }
    group.rows.push({ row, index });
  });

  const result: GroupedSheet<T>[] = [];
  const usedNames = new Set<string>();
  const consumedKeys = new Set<string>();

  definitions?.forEach((definition, index) => {
    const expectedValues = getDefinitionGroupValues(definition);
    const matchedGroups: RawGroup<T>[] = [];
    rawGroups.forEach((group) => {
      if (consumedKeys.has(group.key)) {
        return;
      }
      const isMatched = expectedValues
        ? matchesFilterValue(group.value, expectedValues)
        : definition.rawName === group.name ||
          definition.name === group.name ||
          String(group.value) === definition.rawName;
      if (isMatched) {
        consumedKeys.add(group.key);
        matchedGroups.push(group);
      }
    });
    result.push({
      name: ensureUniqueSheetName(
        definition.rawName,
        usedNames,
        `Sheet${index + 1}`
      ),
      value: expectedValues?.length === 1 ? expectedValues[0] : undefined,
      columns: definition.columns,
      // 多个分组合并到同一个 sheet 时保持原数据的行顺序
      rows: matchedGroups
        .flatMap((group) => group.rows)
        .sort((a, b) => a.index - b.index)
        .map(({ row }) => row),
    });
  });

  rawGroups.forEach((group) => {
    if (consumedKeys.has(group.key)) {
      return;
    }
    result.push({
      name: ensureUniqueSheetName(
        group.name,
        usedNames,
        `Sheet${result.length + 1}`
      ),
      value: group.value,
      columns,
      rows: group.rows.map(({ row }) => row),
    });
  });

  return result;
};

const transformRowsForExport = (
  columns: Column[],
  rows: Record<string, any>[]
): Record<string, any>[] => {
  // 处理表头
  const headers = columns.map((col) => ({
    key: col.name,
    header: col.label || col.name,
    type: (col as any).type,
    mode: (col as any).props?.mode,
  }));

  // 处理数据，确保数据格式正确
  return rows.map((row) => {
    const exportRow: Record<string, any> = {};
    headers.forEach((header) => {
      let value = row[header.key];

      // 处理数组类型的值（如 select 多选、cascader 多选等）
      if (Array.isArray(value)) {
        // 对于多选模式，将数组转换为逗号加空格分隔的字符串
        if (
          header.type === "select" &&
          (header.mode === "multiple" || header.mode === "tags")
        ) {
          value = value.length > 0 ? value.join(", ") : "";
        } else if (header.type === "cascader") {
          value = JSON.stringify(value);
        } else {
          // 其他数组类型统一按逗号加空格分隔格式处理
          value = value.length > 0 ? value.join(", ") : "";
        }
      } else if (value === undefined || value === null) {
        // 处理未定义或null值，转换为空字符串
        value = "";
      }

      exportRow[header.header] = value;
    });
    return exportRow;
  });
};

// 模板示例数据使用列 label 或 name 作为 key
const getColumnFieldValueFromExample = (
  columns: Column[],
  row: Record<string, any>,
  field: string
): any => {
  const column = columns.find((col) => col.name === field);
  if (column) {
    if (row[column.name] !== undefined) {
      return row[column.name];
    }
    const header = column.label || column.name;
    if (row[header] !== undefined) {
      return row[header];
    }
  }
  return row[field];
};

// 按 sheet 配置的列（含自定义表头）重建模板示例行，未配置的列不填入
const prepareTemplateRows = (
  sourceColumns: Column[],
  sheetColumns: Column[],
  rows: Record<string, any>[]
): Record<string, any>[] =>
  rows.map((row) => {
    const next: Record<string, any> = {};
    sheetColumns.forEach((col) => {
      const value = getColumnFieldValueFromExample(
        sourceColumns,
        row,
        col.name
      );
      if (value !== undefined) {
        next[col.label || col.name] = value;
      }
    });
    return next;
  });

export const exportToExcel = async (
  columns: Column[],
  fileName: string,
  exportExamples?: Record<string, string>[],
  sheetConfig?: SheetConfig
): Promise<void> => {
  const { utils: XLSXUtils, writeFile: XLSXWriteFile } = await import(
    /* webpackChunkName: "chunks/xlsx.015f" */
    "xlsx"
  );

  const data = exportExamples || [];
  const workbook = XLSXUtils.book_new();
  const normalizedConfig = normalizeSheetConfig(sheetConfig);

  if (!normalizedConfig) {
    const headers = columns.map((col) => ({
      key: col.name,
      header: col.label || col.name,
    }));

    const worksheet = XLSXUtils.json_to_sheet(data, {
      header: headers.map((h) => h.header),
    });
    XLSXUtils.book_append_sheet(workbook, worksheet, "Template");
    XLSXWriteFile(workbook, `${fileName}.xlsx`);
    return;
  }

  const definitions = normalizedConfig.sheets?.length
    ? resolveExplicitSheets(columns, normalizedConfig.sheets)
    : undefined;

  const appendSheet = (
    name: string,
    sheetColumns: Column[],
    rows: Record<string, any>[],
    includeRowId = false
  ): void => {
    const worksheet = XLSXUtils.json_to_sheet(rows, {
      header: sheetColumns.map((col) => col.label || col.name),
    });
    if (includeRowId) {
      appendRowIdColumn(worksheet, sheetColumns.length, rows.length, XLSXUtils);
    }
    XLSXUtils.book_append_sheet(workbook, worksheet, name);
  };

  if (normalizedConfig.groupBy) {
    const grouped = splitRowsByGroup(
      data,
      columns,
      normalizedConfig.groupBy,
      definitions,
      (row, field) => getColumnFieldValueFromExample(columns, row, field)
    );
    if (grouped.length === 0) {
      appendSheet("Template", columns, []);
    } else {
      grouped.forEach((group) =>
        appendSheet(
          group.name,
          group.columns,
          prepareTemplateRows(columns, group.columns, group.rows)
        )
      );
    }
  } else {
    const sheets = definitions!;
    sheets.forEach((sheet) =>
      appendSheet(
        sheet.name,
        sheet.columns,
        prepareTemplateRows(columns, sheet.columns, data),
        true
      )
    );
  }

  XLSXWriteFile(workbook, `${fileName}.xlsx`);
};

// 新增导出表单数据的函数
export const exportFormData = async (
  columns: Column[],
  formData: Record<string, any>[],
  fileName: string,
  sheetConfig?: SheetConfig
): Promise<void> => {
  const { utils: XLSXUtils, writeFile: XLSXWriteFile } = await import(
    /* webpackChunkName: "chunks/xlsx.015f" */
    "xlsx"
  );

  const workbook = XLSXUtils.book_new();
  const normalizedConfig = normalizeSheetConfig(sheetConfig);

  if (!normalizedConfig) {
    // 创建工作表和工作簿
    const worksheet = XLSXUtils.json_to_sheet(
      transformRowsForExport(columns, formData)
    );
    XLSXUtils.book_append_sheet(workbook, worksheet, "Data");
    XLSXWriteFile(workbook, `${fileName}.xlsx`);
    return;
  }

  const definitions = normalizedConfig.sheets?.length
    ? resolveExplicitSheets(columns, normalizedConfig.sheets)
    : undefined;

  if (normalizedConfig.groupBy) {
    const grouped = splitRowsByGroup(
      formData || [],
      columns,
      normalizedConfig.groupBy,
      definitions,
      (row, field) => row[field]
    );
    if (grouped.length === 0) {
      const worksheet = XLSXUtils.json_to_sheet(
        transformRowsForExport(columns, [])
      );
      XLSXUtils.book_append_sheet(workbook, worksheet, "Data");
    } else {
      grouped.forEach((group) => {
        const worksheet = XLSXUtils.json_to_sheet(
          transformRowsForExport(group.columns, group.rows)
        );
        XLSXUtils.book_append_sheet(workbook, worksheet, group.name);
      });
    }
  } else {
    const sheets = definitions!;
    sheets.forEach((sheet) => {
      const rows = transformRowsForExport(sheet.columns, formData || []);
      const worksheet = XLSXUtils.json_to_sheet(rows);
      appendRowIdColumn(
        worksheet,
        sheet.columns.length,
        rows.length,
        XLSXUtils
      );
      XLSXUtils.book_append_sheet(workbook, worksheet, sheet.name);
    });
  }

  XLSXWriteFile(workbook, `${fileName}.xlsx`);
};

interface ParsedSheetRow {
  row: Record<string, any>;
  rowId?: string;
}

const parseSheetRows = (
  worksheet: any,
  columns: Column[],
  XLSXUtils: any,
  keepEmptyRows = false
): ParsedSheetRow[] => {
  const jsonData: Record<string, any>[] = XLSXUtils.sheet_to_json(worksheet, {
    raw: false, // 返回格式化的字符串
  });

  // 增强数据验证和转换逻辑
  const parsedRows = jsonData.map((rawRow: Record<string, any>) => {
    const transformedRow: Record<string, any> = {};

    columns.forEach((col) => {
      const header = col.label || col.name;
      // 表头与列 label 不匹配时，兼容使用列 name 作为表头的情况
      const value =
        rawRow[header] !== undefined
          ? rawRow[header]
          : header === col.name
          ? undefined
          : rawRow[col.name];
      // 添加类型检查和转换
      transformedRow[col.name] = validateAndTransformValue(value, col);
    });

    const rawRowId = rawRow[ROW_ID_HEADER];
    return {
      row: transformedRow,
      rowId:
        rawRowId === undefined || rawRowId === null || rawRowId === ""
          ? undefined
          : String(rawRowId),
    };
  });

  return keepEmptyRows
    ? parsedRows
    : parsedRows.filter(({ row }) =>
        Object.values(row).some((value) => value !== undefined)
      );
};

const transformSheetRows = (
  worksheet: any,
  columns: Column[],
  XLSXUtils: any,
  keepEmptyRows = false
): Record<string, any>[] =>
  parseSheetRows(worksheet, columns, XLSXUtils, keepEmptyRows).map(
    ({ row }) => row
  );

// 兼容没有隐藏行标识列的文件，按行位置合并各 sheet 的数据
const mergeSheetRowsByIndex = (
  sheetRows: Record<string, any>[][]
): Record<string, any>[] => {
  const maxLength = sheetRows.reduce(
    (max, rows) => Math.max(max, rows.length),
    0
  );
  return Array.from({ length: maxLength }, (_, index) => {
    const mergedRow: Record<string, any> = {};
    sheetRows.forEach((rows) => {
      const row = rows[index];
      if (!row) {
        return;
      }
      Object.entries(row).forEach(([field, value]) => {
        if (value !== undefined) {
          mergedRow[field] = value;
        }
      });
    });
    return mergedRow;
  });
};

// 显式 sheet 模式下同一行的数据可能拆分到多个 sheet，
// 优先按隐藏行标识合并；没有行标识时退回按行位置合并
const mergeExplicitSheetRows = (
  sheetRows: ParsedSheetRow[][]
): Record<string, any>[] => {
  const hasRowId = sheetRows.some((rows) =>
    rows.some(({ rowId }) => rowId !== undefined)
  );
  if (!hasRowId) {
    return mergeSheetRowsByIndex(
      sheetRows.map((rows) => rows.map(({ row }) => row))
    );
  }

  const mergedRowMap = new Map<string, Record<string, any>>();
  sheetRows.forEach((rows) => {
    rows.forEach(({ row, rowId }, index) => {
      const key = rowId ?? String(index + 1);
      const mergedRow = mergedRowMap.get(key) ?? {};
      Object.entries(row).forEach(([field, value]) => {
        if (value !== undefined) {
          mergedRow[field] = value;
        }
      });
      mergedRowMap.set(key, mergedRow);
    });
  });

  const entries = Array.from(mergedRowMap.entries());
  if (entries.every(([key]) => /^\d+$/.test(key))) {
    entries.sort((a, b) => Number(a[0]) - Number(b[0]));
  }
  return entries.map(([, row]) => row);
};

// importFilter 支持逗号分隔的字段名字符串，也兼容直接传入字段名数组
const normalizeImportFilterFields = (
  importFilter?: string | string[]
): string[] => {
  if (Array.isArray(importFilter)) {
    return importFilter
      .map((fieldName) => String(fieldName ?? "").trim())
      .filter(Boolean);
  }
  if (typeof importFilter === "string" && importFilter.length) {
    return importFilter
      .split(",")
      .map((fieldName) => fieldName.trim())
      .filter(Boolean);
  }
  return [];
};

const applyImportFilter = (
  rows: Record<string, any>[],
  columns: Column[],
  importFilter?: string | string[]
): Record<string, any>[] => {
  let transformedData = rows;

  // 如果提供了ImportFilter，则根据指定字段进行去重
  // ========== 新增：根据 importFilter 字段的 options 进行过滤 ==========
  const filterFields = normalizeImportFilterFields(importFilter);
  if (filterFields.length) {
    const filterFieldConfigs = filterFields
      .map((fieldName) => {
        const column = columns.find((col) => col.name === fieldName);
        if (!column) {
          return null;
        }

        // 获取 options 列表（支持按行配置的二维 options 以及函数形式的 options）
        const options = getColumnOptions(column);

        return {
          fieldName,
          column,
          options,
        };
      })
      .filter(
        (config): config is NonNullable<typeof config> => config !== null
      );

    if (filterFieldConfigs.length === 0) {
      return transformedData;
    }

    // 第一步：根据 options 过滤无效数据
    transformedData = transformedData.filter((row) => {
      for (const config of filterFieldConfigs) {
        const value = row[config.fieldName];

        // 如果值为空，保留该行（允许空值）
        if (value === undefined || value === null || value === "") {
          continue;
        }

        // 如果 options 为空数组，不过滤（允许所有值）
        if (config.options.length === 0) {
          continue;
        }
        // 检查 value 是否在 options 中（同时接受 option 的 value 与 label 文本）
        const optionValues = new Set<string>();
        config.options.forEach((option) => {
          const optionValue = getOptionValue(option);
          if (optionValue !== undefined && optionValue !== null) {
            optionValues.add(String(optionValue));
          }
          if (isObject(option)) {
            const optionLabel = (option as Record<string, any>).label;
            if (optionLabel !== undefined && optionLabel !== null) {
              optionValues.add(String(optionLabel));
            }
          }
        });
        const isValid = Array.isArray(value)
          ? value.every((item) => optionValues.has(String(item)))
          : optionValues.has(String(value));

        if (!isValid) {
          return false;
        }
      }
      return true;
    });

    // 第二步：根据 importFilter 字段组合进行去重
    const uniqueData: Record<string, any>[] = [];
    const seen = new Set<string>();

    const dedupeFields = filterFields.filter((field) =>
      filterFieldConfigs.some((config) => config.fieldName === field)
    );

    transformedData.forEach((row) => {
      const keyParts = dedupeFields.map((field) => {
        const value = row[field];
        return value === undefined || value === null
          ? "__NULL__"
          : String(value);
      });

      // 去重字段全部为空时不参与去重（如 groupBy 导入时分组字段未回填），避免所有行被折叠为一行
      if (keyParts.every((part) => part === "__NULL__" || part === "")) {
        uniqueData.push(row);
        return;
      }

      const filterKey = keyParts.join("|");
      if (!seen.has(filterKey)) {
        seen.add(filterKey);
        uniqueData.push(row);
      }
    });

    transformedData = uniqueData;
  }

  return transformedData;
};

export const importFromExcel = async (
  file: File,
  columns: Column[],
  importFilter?: string | string[],
  sheetConfig?: SheetConfig
): Promise<Record<string, any>[]> => {
  // sha1 hash of "dynamic-form-item-v2" starts with "015f"
  const { utils: XLSXUtils, read: XLSXRead } = await import(
    /* webpackChunkName: "chunks/xlsx.015f" */
    "xlsx"
  );

  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      if (!e.target?.result) {
        reject(new Error("Failed to read file"));
        return;
      }

      const data = new Uint8Array(e.target.result as ArrayBuffer);
      const workbook = XLSXRead(data, { type: "array" });

      if (!workbook.SheetNames.length) {
        reject(new Error("No sheets found in workbook"));
        return;
      }

      const normalizedConfig = normalizeSheetConfig(sheetConfig);
      let transformedData: Record<string, any>[] = [];

      if (!normalizedConfig) {
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        transformedData = transformSheetRows(worksheet, columns, XLSXUtils);
      } else {
        const definitions = normalizedConfig.sheets?.length
          ? resolveExplicitSheets(columns, normalizedConfig.sheets)
          : undefined;
        const isGrouped = !!normalizedConfig.groupBy;
        const explicitSheetRows: ParsedSheetRow[][] = [];

        workbook.SheetNames.forEach((sheetName) => {
          const worksheet = workbook.Sheets[sheetName];
          const matchedDefinition = definitions?.find(
            (definition) =>
              normalizeSheetName(definition.rawName, "").toLowerCase() ===
                sheetName.toLowerCase() ||
              definition.name.toLowerCase() === sheetName.toLowerCase()
          );
          const sheetColumns = matchedDefinition?.columns ?? columns;

          if (isGrouped) {
            transformedData.push(
              ...transformSheetRows(worksheet, sheetColumns, XLSXUtils)
            );
          } else {
            explicitSheetRows.push(
              parseSheetRows(worksheet, sheetColumns, XLSXUtils, true)
            );
          }
        });

        if (!isGrouped) {
          transformedData = mergeExplicitSheetRows(explicitSheetRows);
        }
      }

      resolve(applyImportFilter(transformedData, columns, importFilter));
    };

    reader.onerror = reject;

    reader.readAsArrayBuffer(file);
  });
};

export function validateAndTransformValue(
  value: string | undefined,
  column: Column
): any {
  // 如果值为空，则返回空值
  const trimValue = value?.trim();
  if (trimValue === undefined || trimValue === "") {
    return undefined;
  }

  // 根据类型，处理不同的值
  switch (column.type) {
    case "cascader":
      try {
        const parsedValue = JSON.parse(trimValue);
        if (Array.isArray(parsedValue)) {
          return parsedValue;
        }
      } catch {
        // eslint-disable-next-line no-empty
      }
      // 尝试按 / 分割
      return trimValue.split("/").map((v) => v.trim());

    case "inputNumber":
      // 兼容非数字(NaN)
      return Number(trimValue) || 0;

    case "select":
      if (column.props?.mode === "multiple") {
        try {
          const parsedValue = JSON.parse(trimValue);
          if (Array.isArray(parsedValue)) {
            return parsedValue;
          }
        } catch {
          // eslint-disable-next-line no-empty
        }
        // 如果换行符数量小于等于1，则按逗号分割
        const trySplitLines = trimValue.split("\n").map((v) => v.trim());
        if (trySplitLines.length <= 1) {
          return trimValue.split(",").map((v) => v.trim());
        }
        return trySplitLines;
      } else {
        return trimValue;
      }

    case "checkbox": {
      const trimmedValue = trimValue.toLowerCase();
      // 明确的 false 值
      if (
        trimmedValue === "false" ||
        trimmedValue === "0" ||
        trimmedValue === "no" ||
        trimmedValue === "n" ||
        trimmedValue === "否"
      ) {
        return false;
      }
      // 其他所有情况都是 true
      return true;
    }

    case "timeRangePicker": {
      try {
        const parsedValue = JSON.parse(trimValue);
        if (
          isObject(parsedValue) &&
          "startTime" in parsedValue &&
          "endTime" in parsedValue
        ) {
          return parsedValue;
        }
      } catch {
        // eslint-disable-next-line no-empty
      }
      // 尝试按 ~ 分割
      let trySplit = trimValue.split("~").map((v) => v.trim());
      if (trySplit.length <= 1) {
        trySplit = trimValue.split(",").map((v) => v.trim());
      }
      const [startTime, endTime] = trySplit;
      return { startTime, endTime };
    }

    case "textArea":
    case "input":
    case "inputPassword":
    case "autoComplete":
    default:
      return trimValue;
  }
}
