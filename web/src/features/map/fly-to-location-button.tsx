import { Button } from "@/components/ui/button.tsx";
import { Icon, Spinner } from "@chakra-ui/react";
import { FaLocationArrow, FaLocationCrosshairs } from "react-icons/fa6";
import type { LocationTrackingMode } from "./map.tsx";

interface Props {
  trackingMode: LocationTrackingMode;
  onClick: () => void;
}

export function FlyToLocationButton({ trackingMode, onClick }: Props) {
  const isFollowing = trackingMode === "follow";
  const isLocating = trackingMode === "locating";

  return (
    <Button
      variant="ghost"
      boxSize="3rem"
      padding={0}
      borderRadius="full"
      color={isFollowing ? "#1a73e8" : "nm.ink"}
      aria-label={isLocating ? "現在地を取得中" : "現在地を表示"}
      aria-pressed={isFollowing}
      aria-busy={isLocating}
      onClick={onClick}
    >
      {isLocating ? (
        <Spinner size="sm" aria-hidden="true" />
      ) : (
        <Icon boxSize={isFollowing ? "1.25rem" : "1.5rem"} aria-hidden="true">
          {isFollowing ? <FaLocationArrow /> : <FaLocationCrosshairs />}
        </Icon>
      )}
    </Button>
  );
}
