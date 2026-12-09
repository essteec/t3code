import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 96 / 58;
  return (
    <Svg
      accessibilityLabel="ST"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="0 0 96 58"
    >
      <ThemedPath
        d="M44 4L38 14H18C14.5 14 12.5 15.8 12.5 18.2C12.5 20.6 14.5 22.2 18.5 22.2H31C41 22.2 46.5 27.2 46.5 36.2C46.5 46.6 39.2 54 27.5 54H3L9 44H27C31.8 44 34.5 41.6 34.5 37.8C34.5 34.6 32.2 32.8 27.5 32.8H16.5C7 32.8 1.5 27.6 1.5 19.2C1.5 9.8 8.6 4 19.5 4H44ZM94 4V14.5H77V54H64.5V14.5H49L55 4H94Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
