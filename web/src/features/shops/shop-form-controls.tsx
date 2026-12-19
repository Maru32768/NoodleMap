import { Box, Input } from "@chakra-ui/react";

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <Box
      as="label"
      display="block"
      fontFamily="mono"
      fontSize="10px"
      letterSpacing="0.15em"
      textTransform="uppercase"
      color="nm.inkMuted"
      mb="5px"
    >
      {children}
    </Box>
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
  return (
    <Input
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      type={type}
      step={step}
      placeholder={placeholder}
      maxLength={maxLength}
      w="100%"
      px="12px"
      py="8px"
      h="auto"
      bg="nm.bg"
      border="1px solid"
      borderColor="nm.line"
      borderRadius="nmMd"
      fontSize="13px"
      fontFamily={mono ? "mono" : "body"}
      color="nm.ink"
      _focus={{ borderColor: "nm.shu", bg: "white", boxShadow: "none" }}
      // Field.Root marks the input invalid; the borderColor above would hide it.
      _invalid={{ borderColor: "border.error" }}
    />
  );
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
