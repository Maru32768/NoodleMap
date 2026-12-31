import {
  Box,
  chakra,
  IconButton,
  Input,
  useFieldContext,
} from "@chakra-ui/react";
import { LuX } from "react-icons/lu";

export function FieldLabel({
  children,
  forInput = false,
}: {
  children: React.ReactNode;
  forInput?: boolean;
}) {
  const field = useFieldContext();
  return (
    <chakra.label
      htmlFor={forInput ? field?.ids.control : undefined}
      display="block"
      fontFamily="mono"
      fontSize="11px"
      letterSpacing="0.15em"
      textTransform="uppercase"
      color="nm.inkMuted"
      mb="5px"
    >
      {children}
    </chakra.label>
  );
}

export function FormInput({
  value,
  onChange,
  mono,
  type,
  step,
  placeholder,
  maxLength,
  ariaLabel,
}: {
  value: string | number;
  onChange: (v: string) => void;
  mono?: boolean;
  type?: string;
  step?: number;
  placeholder?: string;
  maxLength?: number;
  ariaLabel?: string;
}) {
  const input = (
    <Input
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      type={type}
      step={step}
      placeholder={placeholder}
      maxLength={maxLength}
      w="100%"
      minW="0"
      px="12px"
      py="8px"
      h="auto"
      bg="nm.bg"
      border="1px solid"
      borderColor="nm.inkFaint"
      borderRadius="nmMd"
      fontSize="13px"
      fontFamily={mono ? "mono" : "body"}
      color="nm.ink"
      _focus={{ borderColor: "nm.shu", bg: "nm.field", boxShadow: "none" }}
      // Field.Root marks the input invalid; the borderColor above would hide it.
      _invalid={{ borderColor: "border.error" }}
    />
  );

  // Mobile native date pickers offer Reset (today) instead of Clear; provide an explicit clear button.
  if (type === "date" && String(value)) {
    return (
      <Box display="flex" alignItems="center" gap="4px" w="100%">
        {input}
        <IconButton
          type="button"
          variant="ghost"
          size="xs"
          flexShrink={0}
          color="nm.inkMuted"
          aria-label={ariaLabel ? `${ariaLabel}をクリア` : "日付をクリア"}
          onClick={() => onChange("")}
        >
          <LuX size={14} aria-hidden="true" />
        </IconButton>
      </Box>
    );
  }

  return input;
}

export const quietButtonProps = {
  variant: "plain",
  px: "14px",
  py: "9px",
  h: "auto",
  minH: "auto",
  fontSize: "13px",
  fontWeight: 500,
  rounded: "nmMd",
  bg: "nm.paper",
  color: "nm.inkMuted",
  border: "1px solid",
  borderColor: "nm.line",
  _hover: { borderColor: "nm.ink", color: "nm.ink" },
} as const;
