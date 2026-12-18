import { chakra } from "@chakra-ui/react";
import { Link } from "react-router";

export const UnderlineLink = chakra(Link, {
  base: { textDecoration: "underline" },
});
