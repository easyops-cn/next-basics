import { describe, it, expect, jest } from "@jest/globals";
import {
  exportToExcel,
  exportFormData,
  importFromExcel,
  validateAndTransformValue,
} from "./excelUtils";
import { Column } from "../interfaces";
import { utils, read, writeFile } from "xlsx";

// Add mock setup at the top level, before any describe blocks
jest.mock("xlsx", () => ({
  utils: {
    json_to_sheet: jest.fn(),
    book_new: jest.fn(),
    book_append_sheet: jest.fn(),
    sheet_to_json: jest.fn(),
  },
  read: jest.fn(),
  writeFile: jest.fn(),
}));

describe("excelUtils", () => {
  // Remove jest.mock() calls from beforeEach blocks
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("exportToExcel", () => {
    const mockColumns: Column[] = [
      { name: "name", label: "姓名", type: "input", props: {} },
      { name: "age", type: "inputNumber", props: {} },
    ];

    it("should create worksheet with correct headers", async () => {
      await exportToExcel(mockColumns, "test", [{ 姓名: "张三", age: "20" }]);

      expect(utils.json_to_sheet).toHaveBeenCalledWith(
        [{ 姓名: "张三", age: "20" }],
        {
          header: ["姓名", "age"],
        }
      );
    });

    it("should create worksheet with correct headers but no example", async () => {
      await exportToExcel(mockColumns, "test", undefined);

      expect(utils.json_to_sheet).toHaveBeenCalledWith([], {
        header: ["姓名", "age"],
      });
    });

    it("should create and save workbook", async () => {
      const mockWorksheet = {};
      const mockWorkbook = {};

      (utils.json_to_sheet as jest.Mock).mockReturnValue(mockWorksheet);
      (utils.book_new as jest.Mock).mockReturnValue(mockWorkbook);

      await exportToExcel(mockColumns, "test");

      expect(utils.book_new).toHaveBeenCalled();
      expect(utils.book_append_sheet).toHaveBeenCalledWith(
        mockWorkbook,
        mockWorksheet,
        "Template"
      );
      expect(writeFile).toHaveBeenCalledWith(mockWorkbook, "test.xlsx");
    });
  });

  describe("multi-sheet export", () => {
    const columns: Column[] = [
      {
        name: "type",
        label: "类型",
        type: "select",
        props: {
          options: [
            { label: "主机", value: "host" },
            { label: "网络", value: "network" },
          ],
        },
      },
      { name: "name", label: "名称", type: "input", props: {} },
      { name: "age", label: "年龄", type: "inputNumber", props: {} },
    ];

    const getAppendedSheetNames = (): string[] =>
      (utils.book_append_sheet as jest.Mock).mock.calls.map(
        (call: any[]) => call[2] as string
      );

    it("should extract configured columns from every example into explicitly declared sheets", async () => {
      const examples = [
        { 类型: "host", 名称: "h1", 年龄: "1" },
        { 类型: "network", 名称: "n1", 年龄: "2" },
      ];

      await exportToExcel(columns, "test", examples, {
        sheets: [
          { name: "主机", columns: ["type", "name"] },
          { name: "网络", columns: ["name"] },
        ],
      });

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(
        1,
        [
          { 类型: "host", 名称: "h1" },
          { 类型: "network", 名称: "n1" },
        ],
        { header: ["类型", "名称"] }
      );
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(
        2,
        [{ 名称: "h1" }, { 名称: "n1" }],
        { header: ["名称"] }
      );
      expect(getAppendedSheetNames()).toEqual(["主机", "网络"]);
      expect(writeFile).toHaveBeenCalledWith(expect.anything(), "test.xlsx");
    });

    it("should extract configured columns from every row for explicitly declared sheets", async () => {
      await exportFormData(
        columns,
        [
          { type: "host", name: "h1", age: 1 },
          { type: "network", name: "n1", age: 2 },
          { type: "host", name: "h2", age: 3 },
        ],
        "test",
        {
          sheets: [
            { name: "主机", columns: ["name"] },
            { name: "网络", columns: ["type", "name", "age"] },
          ],
        }
      );

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(1, [
        { 名称: "h1" },
        { 名称: "n1" },
        { 名称: "h2" },
      ]);
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(2, [
        { 类型: "host", 名称: "h1", 年龄: 1 },
        { 类型: "network", 名称: "n1", 年龄: 2 },
        { 类型: "host", 名称: "h2", 年龄: 3 },
      ]);
      expect(getAppendedSheetNames()).toEqual(["主机", "网络"]);
    });

    it("should append hidden row id column for explicitly declared data sheets", async () => {
      const mockWorksheet: Record<string, any> = { "!ref": "A1:A2" };
      (utils.json_to_sheet as jest.Mock).mockReturnValueOnce(mockWorksheet);

      await exportFormData(columns, [{ name: "h1" }], "test", {
        sheets: [{ name: "主机", columns: ["name"] }],
      });

      expect(mockWorksheet.B1).toEqual({ t: "s", v: "__row_id__" });
      expect(mockWorksheet.B2).toEqual({ t: "n", v: 1 });
      expect(mockWorksheet["!cols"]).toEqual([{}, { hidden: true }]);
    });

    it("should split row columns into multiple sheets according to columns config", async () => {
      await exportFormData(
        columns,
        [
          { type: "host", name: "h1", age: 1 },
          { type: "network", name: "n1", age: 2 },
        ],
        "test",
        {
          sheets: [
            {
              name: "设备",
              columns: [{ name: "name", label: "设备名称" }, "age"],
            },
            {
              name: "全部",
              columns: ["age", { name: "name", label: "名称(全部)" }],
            },
          ],
        }
      );

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(1, [
        { 设备名称: "h1", 年龄: 1 },
        { 设备名称: "n1", 年龄: 2 },
      ]);
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(2, [
        { 年龄: 1, "名称(全部)": "h1" },
        { 年龄: 2, "名称(全部)": "n1" },
      ]);
      expect(getAppendedSheetNames()).toEqual(["设备", "全部"]);
    });

    it("should use custom column labels for declared sheets in template export", async () => {
      await exportToExcel(
        columns,
        "test",
        [{ 类型: "host", 名称: "h1", 年龄: "1" }],
        {
          sheets: [
            {
              name: "主机",
              columns: [
                { name: "type", label: "设备类型" },
                { name: "name", label: "设备名称" },
              ],
            },
          ],
        }
      );

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(
        1,
        [{ 设备类型: "host", 设备名称: "h1" }],
        { header: ["设备类型", "设备名称"] }
      );
      expect(getAppendedSheetNames()).toEqual(["主机"]);
    });

    it("should group form data by column value and use option label as sheet name", async () => {
      await exportFormData(
        columns,
        [
          { type: "host", name: "h1", age: 1 },
          { type: "network", name: "n1", age: 2 },
          { type: "host", name: "h2", age: 3 },
        ],
        "test",
        { groupBy: "type" }
      );

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(1, [
        { 类型: "host", 名称: "h1", 年龄: 1 },
        { 类型: "host", 名称: "h2", 年龄: 3 },
      ]);
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(2, [
        { 类型: "network", 名称: "n1", 年龄: 2 },
      ]);
      expect(getAppendedSheetNames()).toEqual(["主机", "网络"]);
    });

    it("should group template examples by column value", async () => {
      await exportToExcel(
        columns,
        "test",
        [
          { 名称: "h1", 类型: "host" },
          { 名称: "n1", 类型: "network" },
        ],
        { groupBy: "type" }
      );

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(
        1,
        [{ 名称: "h1", 类型: "host" }],
        { header: ["类型", "名称", "年龄"] }
      );
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(
        2,
        [{ 名称: "n1", 类型: "network" }],
        { header: ["类型", "名称", "年龄"] }
      );
      expect(getAppendedSheetNames()).toEqual(["主机", "网络"]);
    });

    it("should put multiple group values into one sheet when grouping template examples", async () => {
      await exportToExcel(
        columns,
        "test",
        [
          { 类型: "host", 名称: "h1" },
          { 类型: "network", 名称: "n1" },
          { 类型: "host", 名称: "h2" },
          { 类型: "storage", 名称: "s1" },
        ],
        {
          groupBy: "type",
          sheets: [
            {
              name: "主机与网络",
              value: ["host", "network"],
              columns: ["name"],
            },
            { name: "存储", value: "storage", columns: ["name", "age"] },
          ],
        }
      );

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(
        1,
        [{ 名称: "h1" }, { 名称: "n1" }, { 名称: "h2" }],
        { header: ["名称"] }
      );
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(2, [{ 名称: "s1" }], {
        header: ["名称", "年龄"],
      });
      expect(getAppendedSheetNames()).toEqual(["主机与网络", "存储"]);
    });

    it("should group rows by value with configured sheet name, columns and value", async () => {
      const enabledColumns: Column[] = [
        {
          name: "enabled",
          label: "是否启用",
          type: "select",
          props: {
            options: [
              { label: "是", value: "是" },
              { label: "否", value: "否" },
            ],
          },
        },
        { name: "name", label: "名称", type: "input", props: {} },
        { name: "remark", label: "备注", type: "textArea", props: {} },
      ];

      await exportFormData(
        enabledColumns,
        [
          { enabled: "是", name: "a", remark: "r1" },
          { enabled: "否", name: "b", remark: "r2" },
          { enabled: "是", name: "c", remark: "r3" },
          { enabled: "其他", name: "d", remark: "r4" },
        ],
        "test",
        {
          groupBy: "enabled",
          sheets: [
            { name: "已启用", value: "是", columns: ["name"] },
            { name: "未启用", value: "否", columns: ["name", "remark"] },
          ],
        }
      );

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(1, [
        { 名称: "a" },
        { 名称: "c" },
      ]);
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(2, [
        { 名称: "b", 备注: "r2" },
      ]);
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(3, [
        { 是否启用: "其他", 名称: "d", 备注: "r4" },
      ]);
      expect(getAppendedSheetNames()).toEqual(["已启用", "未启用", "其他"]);
    });

    it("should put multiple group values into one sheet and another value into another sheet", async () => {
      await exportFormData(
        columns,
        [
          { type: "host", name: "h1", age: 1 },
          { type: "network", name: "n1", age: 2 },
          { type: "host", name: "h2", age: 3 },
          { type: "storage", name: "s1", age: 4 },
          { type: "other", name: "o1", age: 5 },
        ],
        "test",
        {
          groupBy: "type",
          sheets: [
            {
              name: "主机与网络",
              value: ["host", "network"],
              columns: ["name"],
            },
            { name: "存储", value: "storage", columns: ["name", "age"] },
          ],
        }
      );

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(1, [
        { 名称: "h1" },
        { 名称: "n1" },
        { 名称: "h2" },
      ]);
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(2, [
        { 名称: "s1", 年龄: 4 },
      ]);
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(3, [
        { 类型: "other", 名称: "o1", 年龄: 5 },
      ]);
      expect(getAppendedSheetNames()).toEqual(["主机与网络", "存储", "other"]);
    });

    it("should output declared group sheets even when some groups have no template examples", async () => {
      await exportToExcel(columns, "test", [{ 类型: "host", 名称: "h1" }], {
        groupBy: "type",
        sheets: [
          { name: "主机表", value: "host", columns: ["name"] },
          {
            name: "网络表",
            value: "network",
            columns: ["type", "name"],
          },
        ],
      });

      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(1, [{ 名称: "h1" }], {
        header: ["名称"],
      });
      expect(utils.json_to_sheet).toHaveBeenNthCalledWith(2, [], {
        header: ["类型", "名称"],
      });
      expect(getAppendedSheetNames()).toEqual(["主机表", "网络表"]);
    });

    it("should support sheetConfig wrapped in an extra sheetConfig property", async () => {
      await exportFormData(
        columns,
        [
          { type: "host", name: "h1", age: 1 },
          { type: "network", name: "n1", age: 2 },
        ],
        "test",
        { sheetConfig: { groupBy: "type" } } as any
      );

      expect(getAppendedSheetNames()).toEqual(["主机", "网络"]);
    });

    it("should keep single-sheet behavior when sheetConfig is not configured", async () => {
      await exportFormData(columns, [{ name: "h1" }], "test", {});

      expect(utils.json_to_sheet).toHaveBeenCalledTimes(1);
      expect(getAppendedSheetNames()).toEqual(["Data"]);
    });
  });

  describe("multi-sheet import", () => {
    const columns: Column[] = [
      { name: "type", label: "类型", type: "input", props: {} },
      { name: "name", label: "名称", type: "input", props: {} },
      { name: "age", label: "年龄", type: "inputNumber", props: {} },
    ];

    const setupReader = (): void => {
      const mockFileReader = {
        readAsArrayBuffer: jest.fn(function (this: any) {
          this.onload({ target: { result: new ArrayBuffer(8) } });
        }),
      };
      (global as any).FileReader = jest.fn(() => mockFileReader);
    };

    it("should merge explicitly declared sheets by row index", async () => {
      setupReader();
      const nameSheet = { name: "name" };
      const ageSheet = { name: "age" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["名称", "年龄"],
        Sheets: { 名称: nameSheet, 年龄: ageSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockImplementation((worksheet) =>
        worksheet === nameSheet
          ? [{ 名称: "h1" }, { 名称: "h2" }]
          : [{ 年龄: "10" }, { 年龄: "20" }]
      );

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, columns, undefined, {
        sheets: [
          { name: "名称", columns: ["name"] },
          { name: "年龄", columns: ["age"] },
        ],
      });

      expect(result).toEqual([
        { name: "h1", age: 10 },
        { name: "h2", age: 20 },
      ]);
      expect(result[0].type).toBeUndefined();
      expect(result[1].type).toBeUndefined();
    });

    it("should merge explicitly declared sheets by hidden row id when rows are not aligned", async () => {
      setupReader();
      const nameSheet = { name: "name" };
      const ageSheet = { name: "age" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["名称", "年龄"],
        Sheets: { 名称: nameSheet, 年龄: ageSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockImplementation((worksheet) =>
        worksheet === nameSheet
          ? [
              { __row_id__: "1", 名称: "h1" },
              { __row_id__: "2", 名称: "h2" },
            ]
          : [{ __row_id__: "2", 年龄: "20" }]
      );

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, columns, undefined, {
        sheets: [
          { name: "名称", columns: ["name"] },
          { name: "年龄", columns: ["age"] },
        ],
      });

      expect(result).toEqual([
        { name: "h1", age: undefined },
        { name: "h2", age: 20 },
      ]);
    });

    it("should leave unfilled group field empty when importing", async () => {
      setupReader();
      const selectColumns: Column[] = [
        {
          name: "type",
          label: "类型",
          type: "select",
          props: {
            options: [
              { label: "主机", value: "host" },
              { label: "网络", value: "network" },
            ],
          },
        },
        { name: "name", label: "名称", type: "input", props: {} },
      ];
      const hostSheet = { name: "host" };
      const networkSheet = { name: "network" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["主机", "网络"],
        Sheets: { 主机: hostSheet, 网络: networkSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockImplementation((worksheet) =>
        worksheet === hostSheet ? [{ 名称: "h1" }] : [{ 名称: "n1" }]
      );

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, selectColumns, undefined, {
        groupBy: "type",
      });

      expect(result).toEqual([{ name: "h1" }, { name: "n1" }]);
      expect(result[0].type).toBeUndefined();
      expect(result[1].type).toBeUndefined();
    });

    it("should import rows from a sheet that combines multiple group values", async () => {
      setupReader();
      const combinedSheet = { name: "combined" };
      const storageSheet = { name: "storage" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["主机与网络", "存储"],
        Sheets: { 主机与网络: combinedSheet, 存储: storageSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockImplementation((worksheet) =>
        worksheet === combinedSheet
          ? [{ 名称: "h1" }, { 名称: "n1" }]
          : [{ 名称: "s1", 年龄: "4" }]
      );

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, columns, undefined, {
        groupBy: "type",
        sheets: [
          {
            name: "主机与网络",
            value: ["host", "network"],
            columns: ["name"],
          },
          { name: "存储", value: "storage", columns: ["name", "age"] },
        ],
      });

      expect(result).toEqual([
        { name: "h1" },
        { name: "n1" },
        { name: "s1", age: 4 },
      ]);
    });

    it("should leave unconfigured fields empty in grouped import", async () => {
      setupReader();
      const enabledColumns: Column[] = [
        {
          name: "enabled",
          label: "是否启用",
          type: "select",
          props: {
            options: [
              { label: "是", value: "是" },
              { label: "否", value: "否" },
            ],
          },
        },
        { name: "name", label: "名称", type: "input", props: {} },
        { name: "remark", label: "备注", type: "input", props: {} },
      ];
      const yesSheet = { name: "yes" };
      const noSheet = { name: "no" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["已启用", "未启用"],
        Sheets: { 已启用: yesSheet, 未启用: noSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockImplementation((worksheet) =>
        worksheet === yesSheet
          ? [{ 名称: "a" }, { 名称: "c" }]
          : [{ 名称: "b", 备注: "r2" }]
      );

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, enabledColumns, undefined, {
        groupBy: "enabled",
        sheets: [
          { name: "已启用", value: "是", columns: ["name"] },
          { name: "未启用", value: "否", columns: ["name", "remark"] },
        ],
      });

      expect(result).toEqual([
        { name: "a" },
        { name: "c" },
        { name: "b", remark: "r2" },
      ]);
      expect(result.map((row) => row.enabled)).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    });

    it("should import rows with configured custom column labels", async () => {
      setupReader();
      const hostSheet = { name: "host" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["设备"],
        Sheets: { 设备: hostSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockReturnValue([
        { 设备名称: "h1", 年龄: "10" },
      ]);

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, columns, undefined, {
        sheets: [
          {
            name: "设备",
            columns: [
              { name: "name", label: "设备名称" },
              { name: "age", label: "年龄" },
            ],
          },
        ],
      });

      expect(result).toEqual([{ name: "h1", age: 10 }]);
      expect(result[0].type).toBeUndefined();
    });

    it("should apply importFilter across merged sheets", async () => {
      setupReader();
      const hostSheet = { name: "host" };
      const networkSheet = { name: "network" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["主机", "网络"],
        Sheets: { 主机: hostSheet, 网络: networkSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockImplementation((worksheet) =>
        worksheet === hostSheet
          ? [{ 名称: "h1", 类型: "host" }]
          : [
              { 名称: "h1", 类型: "host" },
              { 名称: "n1", 类型: "network" },
            ]
      );

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, columns, "type", {
        groupBy: "type",
      });

      expect(result).toEqual([
        { type: "host", name: "h1", age: undefined },
        { type: "network", name: "n1", age: undefined },
      ]);
    });

    it("should apply importFilter configured as an array of field names", async () => {
      setupReader();
      const hostSheet = { name: "host" };
      const networkSheet = { name: "network" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["主机", "网络"],
        Sheets: { 主机: hostSheet, 网络: networkSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockImplementation((worksheet) =>
        worksheet === hostSheet
          ? [{ 名称: "h1", 类型: "host" }]
          : [
              { 名称: "h1", 类型: "host" },
              { 名称: "n1", 类型: "network" },
            ]
      );

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, columns, ["type"] as any, {
        groupBy: "type",
      });

      expect(result).toEqual([
        { type: "host", name: "h1", age: undefined },
        { type: "network", name: "n1", age: undefined },
      ]);
    });

    it("should not filter out rows when importFilter column uses per-row options", async () => {
      setupReader();
      const storageSheet = { name: "storage" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["存储"],
        Sheets: { 存储: storageSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockReturnValue([
        { 域名策略: "否", 区域: "南明区" },
      ]);
      const storageColumns: Column[] = [
        {
          name: "domainStrategy",
          label: "域名策略",
          type: "select",
          props: {
            options: [
              [
                { label: "否", value: "否" },
                { label: "是", value: "是" },
              ],
            ],
          },
        },
        { name: "region", label: "区域", type: "input", props: {} },
      ];

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(
        file,
        storageColumns,
        ["domainStrategy"],
        { groupBy: "domainStrategy" }
      );

      expect(result).toEqual([{ domainStrategy: "否", region: "南明区" }]);
    });

    it("should accept option label text when filtering import data", async () => {
      setupReader();
      const storageSheet = { name: "storage" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["存储"],
        Sheets: { 存储: storageSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockReturnValue([
        { 域名策略: "否", 区域: "南明区" },
      ]);
      const storageColumns: Column[] = [
        {
          name: "domainStrategy",
          label: "域名策略",
          type: "select",
          props: {
            options: [
              { label: "否", value: "0" },
              { label: "是", value: "1" },
            ],
          },
        },
        { name: "region", label: "区域", type: "input", props: {} },
      ];

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(
        file,
        storageColumns,
        "domainStrategy"
      );

      expect(result).toEqual([{ domainStrategy: "否", region: "南明区" }]);
    });

    it("should keep rows when importFilter field is missing after groupBy import", async () => {
      setupReader();
      const combinedSheet = { name: "combined" };
      const storageSheet = { name: "storage" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["主机与网络", "存储"],
        Sheets: { 主机与网络: combinedSheet, 存储: storageSheet },
      });
      (utils.sheet_to_json as jest.Mock).mockImplementation((worksheet) =>
        worksheet === combinedSheet
          ? [{ 名称: "h1" }, { 名称: "n1" }]
          : [{ 名称: "s1" }]
      );

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, columns, ["type"] as any, {
        groupBy: "type",
        sheets: [
          { name: "主机与网络", value: ["host", "network"], columns: ["name"] },
          { name: "存储", value: "storage", columns: ["name"] },
        ],
      });

      expect(result).toEqual([{ name: "h1" }, { name: "n1" }, { name: "s1" }]);
    });

    it("should match header by column name when label does not match", async () => {
      setupReader();
      const sheet = { name: "sheet" };
      (read as jest.Mock).mockReturnValue({
        SheetNames: ["存储"],
        Sheets: { 存储: sheet },
      });
      (utils.sheet_to_json as jest.Mock).mockReturnValue([
        { domainStrategy: "否", region: "南明区" },
      ]);
      const storageColumns: Column[] = [
        { name: "domainStrategy", label: "域名策略", type: "input", props: {} },
        { name: "region", label: "区域", type: "input", props: {} },
      ];

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, storageColumns);

      expect(result).toEqual([{ domainStrategy: "否", region: "南明区" }]);
    });
  });

  describe("importFromExcel", () => {
    const mockColumns: Column[] = [
      { name: "name", label: "姓名", type: "input", props: {} },
      { name: "age", type: "inputNumber", props: {} },
    ];

    it("should successfully import excel file", async () => {
      const mockData = [{ 姓名: "John", age: "25" }];

      const mockFileReader = {
        readAsArrayBuffer: jest.fn(function (this: any, blob: Blob) {
          this.onload({ target: { result: new ArrayBuffer(8) } });
        }),
      };

      (global as any).FileReader = jest.fn(() => mockFileReader);

      (read as jest.Mock).mockReturnValue({
        SheetNames: ["Sheet1"],
        Sheets: { Sheet1: {} },
      });
      (utils.sheet_to_json as jest.Mock).mockReturnValue(mockData);

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const result = await importFromExcel(file, mockColumns);

      expect(result).toEqual([{ name: "John", age: 25 }]);
    });

    it("should handle file reading error", async () => {
      const mockFileReader = {
        readAsArrayBuffer: jest.fn(function (this: any, blob: Blob) {
          this.onerror(new Error("File reading failed"));
        }),
      };

      (global as any).FileReader = jest.fn(() => mockFileReader);

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });

      await expect(importFromExcel(file, mockColumns)).rejects.toThrow();
    });

    it("should handle empty workbook", async () => {
      const mockFileReader = {
        readAsArrayBuffer: jest.fn(function (this: any, blob: Blob) {
          this.onload({ target: { result: new ArrayBuffer(8) } });
        }),
      };

      (global as any).FileReader = jest.fn(() => mockFileReader);

      (read as jest.Mock).mockReturnValue({
        SheetNames: [],
      });

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });

      await expect(importFromExcel(file, mockColumns)).rejects.toThrow(
        "No sheets found in workbook"
      );
    });

    it("should handle null file content", async () => {
      const mockFileReader = {
        readAsArrayBuffer: jest.fn(function (this: any, blob: Blob) {
          this.onload({ target: { result: null } });
        }),
      };

      (global as any).FileReader = jest.fn(() => mockFileReader);

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });

      await expect(importFromExcel(file, mockColumns)).rejects.toThrow(
        "Failed to read file"
      );
    });

    it("should handle undefined file content", async () => {
      const mockFileReader = {
        readAsArrayBuffer: jest.fn(function (this: any, blob: Blob) {
          this.onload({});
        }),
      };

      (global as any).FileReader = jest.fn(() => mockFileReader);

      const file = new File([""], "test.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });

      await expect(importFromExcel(file, mockColumns)).rejects.toThrow(
        "Failed to read file"
      );
    });
  });

  describe("validateAndTransformValue", () => {
    describe("empty value", () => {
      it("should return undefined", () => {
        expect(validateAndTransformValue(undefined, undefined)).toBe(undefined);
        expect(validateAndTransformValue("", undefined)).toBe(undefined);
      });
    });
    describe("cascader type", () => {
      const column: Column = { name: "test", type: "cascader", props: {} };

      it("should handle valid JSON string", () => {
        expect(validateAndTransformValue('["a","b"]', column)).toEqual([
          "a",
          "b",
        ]);
        expect(validateAndTransformValue('{"a":"b"}', column)).toEqual([
          '{"a":"b"}',
        ]);
      });

      it("should handle invalid JSON string", () => {
        expect(validateAndTransformValue("invalid json", column)).toEqual([
          "invalid json",
        ]);
      });
    });

    describe("inputNumber type", () => {
      const column: Column = { name: "test", type: "inputNumber", props: {} };

      it("should convert string to number", () => {
        expect(validateAndTransformValue("123", column)).toBe(123);
        expect(validateAndTransformValue("123.45", column)).toBe(123.45);
      });

      it("should handle invalid number string", () => {
        expect(validateAndTransformValue("abc", column)).toBe(0);
        expect(validateAndTransformValue("", column)).toBe(undefined);
      });
    });

    describe("select type with multiple mode", () => {
      const column: Column = {
        name: "test",
        type: "select",
        props: { mode: "multiple" },
      };

      it("should handle comma-separated string", () => {
        expect(validateAndTransformValue("a,b", column)).toEqual(["a", "b"]);
        expect(validateAndTransformValue("a, b", column)).toEqual(["a", "b"]);
      });

      it("should handle JSON-like string", () => {
        expect(validateAndTransformValue('["a","b"]', column)).toEqual([
          "a",
          "b",
        ]);
        expect(validateAndTransformValue("{}", column)).toEqual(["{}"]);
      });
    });

    describe("select type common", () => {
      const column: Column = {
        name: "test",
        type: "select",
        props: {},
      };

      it("should handle value", () => {
        expect(validateAndTransformValue("aaa", column)).toEqual("aaa");
      });
    });

    describe("checkbox type", () => {
      const column: Column = { name: "test", type: "checkbox", props: {} };

      it("should handle boolean strings", () => {
        expect(validateAndTransformValue("true", column)).toBe(true);
        expect(validateAndTransformValue("false", column)).toBe(false);
        expect(validateAndTransformValue("TRUE", column)).toBe(true);
        expect(validateAndTransformValue("FALSE", column)).toBe(false);
        expect(validateAndTransformValue("否", column)).toBe(false);
      });

      it("should handle number-like strings", () => {
        expect(validateAndTransformValue("1", column)).toBe(true);
        expect(validateAndTransformValue("0", column)).toBe(false);
        expect(validateAndTransformValue(" 0 ", column)).toBe(false);
        expect(validateAndTransformValue(" 1 ", column)).toBe(true);
      });

      it("should handle yes/no strings", () => {
        expect(validateAndTransformValue("yes", column)).toBe(true);
        expect(validateAndTransformValue("no", column)).toBe(false);
        expect(validateAndTransformValue("YES", column)).toBe(true);
        expect(validateAndTransformValue("NO", column)).toBe(false);
        expect(validateAndTransformValue("y", column)).toBe(true);
        expect(validateAndTransformValue("n", column)).toBe(false);
        expect(validateAndTransformValue("Y", column)).toBe(true);
        expect(validateAndTransformValue("N", column)).toBe(false);
      });

      it("should handle empty strings", () => {
        expect(validateAndTransformValue("", column)).toBe(undefined);
        expect(validateAndTransformValue(" ", column)).toBe(undefined);
      });

      it("should handle other strings", () => {
        expect(validateAndTransformValue("other", column)).toBe(true);
        expect(validateAndTransformValue("test", column)).toBe(true);
      });
    });

    describe("text input types", () => {
      const textTypes: Column["type"][] = [
        "textArea",
        "input",
        "inputPassword",
        "autoComplete",
      ];

      textTypes.forEach((type) => {
        it(`should pass through values for ${type}`, () => {
          const column: Column = { name: "test", type, props: {} };

          expect(validateAndTransformValue("test value", column)).toBe(
            "test value"
          );
          expect(validateAndTransformValue("aaa", column)).toBe("aaa");
        });
      });
    });

    describe("timeRangePicker type", () => {
      const column: Column = {
        name: "test",
        type: "timeRangePicker",
        props: {},
      };

      it("should handle time range picker", () => {
        expect(
          validateAndTransformValue(
            "2024-01-01 00:00:00~2024-01-01 23:59:59",
            column
          )
        ).toEqual({
          startTime: "2024-01-01 00:00:00",
          endTime: "2024-01-01 23:59:59",
        });
        expect(
          validateAndTransformValue(
            "2024-01-01 00:00:00,2024-01-01 23:59:59",
            column
          )
        ).toEqual({
          startTime: "2024-01-01 00:00:00",
          endTime: "2024-01-01 23:59:59",
        });
        expect(
          validateAndTransformValue(
            '{"startTime":"2024-01-01 00:00:00","endTime":"2024-01-01 23:59:59"}',
            column
          )
        ).toEqual({
          startTime: "2024-01-01 00:00:00",
          endTime: "2024-01-01 23:59:59",
        });
      });
    });
  });
});
