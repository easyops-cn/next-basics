import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { UseBackendConf, UseBrickConf } from "@next-core/brick-types";
import {
  BrickAsComponent,
  EasyopsEmpty,
  EasyopsEmptyProps,
  handleHttpError,
  useProvider,
} from "@next-core/brick-kit";
import { Select, Tag, Tooltip } from "antd";
import {
  formatOptions,
  FormItemWrapper,
  FormItemWrapperProps,
  GeneralComplexOption,
} from "@next-libs/forms";
import style from "./GeneralSelect.module.css";
import { debounce, groupBy, isNil, isEqual, trim, keyBy } from "lodash";
import { GeneralOption } from "@next-libs/forms/dist/types/interfaces";
import { maxTagCountType } from "./index";
import classNames from "classnames";

/**
 * 判断目标元素是否发生文本溢出（内容宽度超过容器可见宽度）。
 */
const isOverflow = (target: HTMLElement | null | undefined): boolean => {
  return Boolean(target && target.offsetWidth < target.scrollWidth);
};

/**
 * 使用 antd Tooltip 包裹内容，仅当文本溢出时才显示提示，
 * 保持与原原生 `title` 行为一致。检测容器自身或其内部首个溢出的后代元素。
 */
const OverflowTooltip: React.FC<{
  children: React.ReactElement;
}> = ({ children }) => {
  const containerRef = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [title, setTitle] = useState("");

  const handleMouseEnter = () => {
    const root = containerRef.current;
    const candidates = root
      ? [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))]
      : [];
    const overflowed = candidates.find(isOverflow);
    if (overflowed) {
      setTitle(overflowed.innerText ?? "");
      setVisible(true);
    } else {
      setVisible(false);
    }
  };

  return (
    <Tooltip
      visible={visible}
      title={title}
      mouseEnterDelay={0}
      mouseLeaveDelay={0}
    >
      {React.cloneElement(children, {
        ref: containerRef,
        onMouseEnter: handleMouseEnter,
        onMouseLeave: () => setVisible(false),
      })}
    </Tooltip>
  );
};

export const match = (input: string, field: string | number) => {
  return field?.toString()?.toLowerCase()?.includes(input.trim().toLowerCase());
};
export const filterSearch = (
  input: string,
  option: any,
  filterByLabelAndValue?: boolean,
  filterByCaption?: boolean
): boolean => {
  return Boolean(
    match(input, option.label) ||
      (filterByLabelAndValue && match(input, option.value)) ||
      (filterByCaption && match(input, option.caption))
  );
};

const applyArgs = (args: any[] | ((query: string) => any[]), query: string) => {
  if (typeof args === "function") {
    return (args as (query: string) => any[]).call(null, query);
  }

  return args;
};

type RequestStatus = "loading" | "success" | "error";

export interface GeneralSelectPropsOfTags extends GeneralComplexOption {
  color?: string;
}

export interface GeneralSelectProps extends FormItemWrapperProps {
  options: GeneralSelectPropsOfTags[];
  optionsWrap?: boolean;
  fields?: Partial<GeneralComplexOption>;
  groupBy?: string;
  mode?: string;
  placeholder?: string;
  value?: any;
  inputBoxStyle?: React.CSSProperties;
  dropdownMatchSelectWidth?: boolean;
  onChange?: (value: any, options: GeneralComplexOption[]) => void;
  onChangeV2?: (value: any) => void;
  onSelect?: (value: any, option?: any) => void;
  onOptionDataChange?: (
    data: GeneralComplexOption | GeneralComplexOption[]
  ) => void;
  onOptionsChange?: (options: GeneralComplexOption[], name: string) => void;
  allowClear?: boolean;
  showSearch?: boolean;
  disabled?: boolean;
  emptyProps?: EasyopsEmptyProps;
  suffix?: {
    useBrick: UseBrickConf;
  };
  hiddenCheckedValueSuffix?: boolean;
  suffixStyle?: React.CSSProperties;
  suffixBrick?: UseBrickConf;
  suffixBrickStyle?: React.CSSProperties;
  onSearch?: (value: string) => void;
  useBackend?: UseBackendConf & {
    onValueChangeArgs?: any[] | ((...args: any[]) => any[]);
    emptyConfig?: Partial<Record<RequestStatus, EasyopsEmptyProps>>;
  };
  onDebounceSearch?: (value: string) => void;
  debounceSearchDelay?: number;
  size?: "small" | "middle" | "large";
  tokenSeparators?: string[];
  popoverPositionType?: "default" | "parent";
  filterByLabelAndValue?: boolean;
  filterByCaption?: boolean;
  dropdownStyle?: React.CSSProperties;
  bordered?: boolean;
  maxTagCount?: maxTagCountType;
  defaultActiveFirstOption?: boolean;
  optionsMode?: string;
}

// TODO(alex): 需要去掉`providers-of-cmdb.cmdb-object-api-list`，这里判断是为了开发者中心构件demo显示需要。
const isSearchable = (value: UseBackendConf): value is UseBackendConf => {
  return typeof value?.provider === "string";
};

export function GeneralSelectLegacy(
  props: GeneralSelectProps,
  ref: any
): React.ReactElement {
  const {
    suffix,
    suffixStyle,
    suffixBrick,
    suffixBrickStyle,
    tokenSeparators,
    hiddenCheckedValueSuffix,
    emptyProps,
    showSearch,
    filterByLabelAndValue,
    filterByCaption,
    onOptionDataChange,
    onOptionsChange,
    defaultActiveFirstOption = false,
    optionsWrap = false,
    optionsMode,
    mode,
  } = props;
  const [checkedValue, setCheckedValue] = useState(props.value);
  const [options, setOptions] = useState<GeneralComplexOption[]>(props.options);
  const [requestStatus, setRequestStatus] = useState<RequestStatus>();
  const [clearEdValue, setClearEdValue] = useState<boolean>(false);
  const shouldTriggerOnValueChangeArgs = useRef(true);
  const curOptionData = useRef<GeneralComplexOption | GeneralComplexOption[]>();
  const request = useProvider({ cache: false });
  React.useEffect(() => {
    if (suffixBrick) {
      // eslint-disable-next-line no-console
      console.log(
        "`suffixBrick` and `suffixBrickStyle` of <forms.general-select> is deprecated, use `suffix` instead"
      );
    }
  }, [suffixBrick]);
  React.useEffect(() => {
    const _value =
      props.mode === "multiple" && !trim(props.value) ? [] : props.value;
    setCheckedValue(_value);
  }, [props.value]);

  useEffect(() => {
    setOptions(props.options);
    onOptionsChange?.(props.options, props.name);
  }, [props.options]);

  useEffect(() => {
    if (props.mode === "multiple") {
      const optionDataMap = keyBy(options, "value");
      const preOptionDataMap = keyBy(curOptionData.current, "value");

      const newOptionsData = []
        .concat(checkedValue ?? [])
        .map((v) => optionDataMap[v] || preOptionDataMap[v]);

      if (!isEqual(curOptionData.current, newOptionsData)) {
        curOptionData.current = newOptionsData;
        onOptionDataChange?.(newOptionsData);
      }
      return;
    } else {
      const newOptionData = options?.find((v) => v.value === checkedValue);
      const preOptionData = curOptionData.current;

      /**
       * 1、value变了会触发一次
       * 2、value相同，但optionData更新了也会触发一次
       */
      if (
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        checkedValue !== preOptionData?.value ||
        (!isNil(checkedValue) &&
          !isNil(newOptionData) &&
          !isEqual(preOptionData, newOptionData))
      ) {
        curOptionData.current = newOptionData;
        onOptionDataChange?.(newOptionData);
      }
    }
  }, [checkedValue, options]);

  const handleChange = (newValue: any): void => {
    shouldTriggerOnValueChangeArgs.current = false;
    props.onChange?.(newValue, options);
    const newValueV2 =
      props.mode === "multiple"
        ? options.filter((item) => newValue.includes(item.value))
        : options.find((item) => item.value === newValue);
    props.onChangeV2?.(newValueV2);
    setCheckedValue(newValue);
    setClearEdValue(isNil(newValue));
  };

  const handleDebounceSearch = React.useMemo(() => {
    return (
      props.onDebounceSearch &&
      debounce(props.onDebounceSearch, props.debounceSearchDelay ?? 300)
    );
  }, [props.onDebounceSearch, props.debounceSearchDelay]);

  const requestIdRef = useRef(0);

  const handleSearchQuery = useCallback(
    (value = "", type: "valueChange" | "search") => {
      if (isSearchable(props.useBackend)) {
        const {
          provider,
          args,
          onValueChangeArgs,
          transform = (data) => data,
        } = props.useBackend;
        (async () => {
          const currentId = ++requestIdRef.current;
          try {
            setRequestStatus("loading");
            const actualArgs = applyArgs(
              type === "search" ? args : onValueChangeArgs,
              value
            );
            const result = await request.query(provider, actualArgs);
            // ignore stale response
            if (isNil(result) || currentId !== requestIdRef.current) return;
            const transformedData = transform(result);
            const actualData = formatOptions(
              transformedData as unknown as GeneralOption[],
              props.fields as any
            );
            setRequestStatus("success");
            setOptions(actualData);
          } catch (e) {
            // ignore stale response
            if (currentId !== requestIdRef.current) return;
            setRequestStatus("error");
            handleHttpError(e);
          }
        })();
      } else {
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        props?.useBackend?.provider &&
          // eslint-disable-next-line no-console
          console.error(
            // eslint-disable-next-line @typescript-eslint/ban-ts-comment
            // @ts-ignore
            `Please use "contract api" instead of "${props?.useBackend?.provider}".`
          );
      }
    },
    [props.useBackend, props.fields, props.value]
  );

  useEffect(() => {
    /**
     * 确保清空之后能重新获取数据
     */
    if (clearEdValue) {
      setTimeout(() => {
        handleSearchQuery(props.value, "valueChange");
        setClearEdValue(false);
      }, 300);
    } else {
      props?.useBackend?.onValueChangeArgs &&
        shouldTriggerOnValueChangeArgs.current &&
        !(Array.isArray(props.value)
          ? props.value.length === 0
          : isNil(props.value)) &&
        handleSearchQuery(props.value, "valueChange");
      shouldTriggerOnValueChangeArgs.current = true;
    }
  }, [props.value, props.fields, props.useBackend, clearEdValue]);

  const handleDebounceBackendSearch = useMemo(() => {
    return debounce(handleSearchQuery, props.debounceSearchDelay || 300);
  }, [props.debounceSearchDelay, handleSearchQuery]);

  const handleSearch = (value: string): void => {
    props.onSearch?.(value);
    handleDebounceSearch?.(value);
    handleDebounceBackendSearch(value, "search");
  };

  const searchProps = useMemo(() => {
    const filterOption = isSearchable(props.useBackend)
      ? false
      : (input: string, option: any) => {
          return filterSearch(
            input,
            option,
            filterByLabelAndValue,
            filterByCaption
          );
        };
    return showSearch
      ? {
          showSearch: true,
          filterOption,
        }
      : {
          showSearch: false,
        };
  }, [filterByLabelAndValue, filterByCaption, showSearch, props.useBackend]);

  const showSuffix = (op: GeneralComplexOption): boolean =>
    hiddenCheckedValueSuffix ? op.value !== checkedValue : true;
  const getOptions = (options: Record<string, any>[]): React.ReactNode => {
    return options.map((op) => (
      <Select.Option
        key={op.value as string}
        value={op.value as string}
        label={op.label}
        caption={op.caption}
        className={classNames(style.itemOption, {
          [style.itemOptionWrap]: optionsWrap,
        })}
        disabled={op.disabled}
      >
        <OverflowTooltip>
          <div
            className={classNames(style.option, {
              [style.wrapOption]: optionsWrap,
            })}
          >
            {mode !== "tags" &&
            mode !== "multiple" &&
            optionsMode === "tags" ? (
              <Tag color={op.color} style={{ borderRadius: "5px" }}>
                {op.label}
              </Tag>
            ) : (
              <div className={style.textContainer}>
                <span
                  className={classNames(style.label, {
                    [style.wrapLabel]: optionsWrap,
                  })}
                >
                  {op.label}
                </span>
                {op.caption && (
                  <span className={style.caption}>{op.caption}</span>
                )}
              </div>
            )}

            {suffix
              ? suffix.useBrick &&
                showSuffix(op as GeneralComplexOption) && (
                  <div className={style.suffixContainer} style={suffixStyle}>
                    <BrickAsComponent useBrick={suffix.useBrick} data={op} />
                  </div>
                )
              : suffixBrick && (
                  <div
                    className={style.suffixContainer}
                    style={suffixBrickStyle}
                  >
                    <BrickAsComponent useBrick={suffixBrick} data={op} />
                  </div>
                )}
          </div>
        </OverflowTooltip>
      </Select.Option>
    ));
  };

  const getOptsGroups = (options: GeneralComplexOption[], category: string) => {
    const optsGroup = Object.entries(groupBy(options, category));

    return optsGroup.map(([label, options]) => (
      <Select.OptGroup key={label} label={label}>
        {getOptions(options)}
      </Select.OptGroup>
    ));
  };

  const notFoundContent = useMemo(() => {
    const _emptyProps =
      (isSearchable(props.useBackend) &&
        props.useBackend.emptyConfig?.[requestStatus]) ||
      emptyProps;
    return <EasyopsEmpty {..._emptyProps} />;
  }, [emptyProps, requestStatus, props.useBackend]);

  // Select 根 DOM 检测：已选中的值/tag 文本溢出时显示 antd Tooltip。
  const selectWrapperRef = useRef<HTMLSpanElement | null>(null);
  const [selectTooltipVisible, setSelectTooltipVisible] = useState(false);
  const [selectTooltipTitle, setSelectTooltipTitle] = useState("");

  return (
    <Tooltip
      visible={selectTooltipVisible}
      onVisibleChange={(open) => {
        if (!open) {
          setSelectTooltipVisible(false);
          return;
        }
        const root = selectWrapperRef.current;
        const candidates = root
          ? [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))]
          : [];
        const overflowed = candidates.find(isOverflow);
        if (overflowed) {
          setSelectTooltipTitle(overflowed.innerText ?? "");
          setSelectTooltipVisible(true);
        } else {
          setSelectTooltipVisible(false);
        }
      }}
      title={selectTooltipTitle}
      overlayStyle={{ maxWidth: "70vw" }}
    >
      <span ref={selectWrapperRef} className={style.selectWrapper}>
        <Select
          ref={ref}
          className={classNames(
            { [style.suffixBrickSelect]: suffix || suffixBrick },
            { [style.wrapHeight]: optionsWrap }
          )}
          {...searchProps}
          value={checkedValue}
          size={props.size}
          maxTagCount={props.maxTagCount}
          disabled={props.disabled}
          defaultActiveFirstOption={defaultActiveFirstOption}
          mode={props.mode as "multiple" | "tags"}
          placeholder={props.placeholder}
          onChange={handleChange}
          onSelect={props.onSelect}
          dropdownMatchSelectWidth={props.dropdownMatchSelectWidth}
          allowClear={props.allowClear}
          style={props.inputBoxStyle}
          onSearch={handleSearch}
          tokenSeparators={tokenSeparators}
          {...(props.popoverPositionType === "parent"
            ? { getPopupContainer: (triggerNode) => triggerNode.parentElement }
            : {})}
          dropdownStyle={{ padding: "2px", ...props.dropdownStyle }}
          notFoundContent={notFoundContent}
          loading={requestStatus === "loading"}
          bordered={props.bordered}
          onBlur={props.onBlur}
          onFocus={() => {
            props.onFocus?.();
            handleSearchQuery("", "search");
          }}
        >
          {props.groupBy
            ? getOptsGroups(options, props.groupBy)
            : getOptions(options)}
        </Select>
      </span>
    </Tooltip>
  );
}

export const RefGeneralSelectLegacy = React.forwardRef(GeneralSelectLegacy);

export function GeneralSelect(props: GeneralSelectProps): React.ReactElement {
  return (
    <FormItemWrapper {...props}>
      <RefGeneralSelectLegacy {...props} />
    </FormItemWrapper>
  );
}
