import React, { useCallback } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ThemeText } from '../../functions/CustomElements';
import ThemeIcon from '../../functions/CustomElements/themeIcon';
import GetThemeColors from '../../hooks/themeColors';
import { FONT } from '../../constants';
import {
  COMPACT_LINE_HEIGHT,
  COMPACT_PAD_Y,
  linesFromHeight,
} from './compactLines';

export const COMPACT_PAD_X = 20;
// Icon (20 or 22) + 12 gap.
const ICON_SLOT = 34;

export default function CompactToastContent({ toast, maxWidth, onMeasure }) {
  const { t } = useTranslation();
  const { tokens } = GetThemeColors();

  const handleLayout = useCallback(
    e => {
      const { width, height } = e.nativeEvent.layout;
      onMeasure?.({
        width,
        height,
        lines: linesFromHeight(height, PixelRatio.getFontScale()),
      });
    },
    [onMeasure],
  );

  return (
    <View
      onLayout={handleLayout}
      style={[styles.row, { maxWidth }]}
      accessible={false}
    >
      {toast.kind === 'clipboard' ? (
        <ThemeIcon
          iconName="Copy"
          size={20}
          colorOverride={tokens.ink}
          styles={styles.icon}
        />
      ) : (
        <View
          style={[
            styles.disc,
            {
              backgroundColor:
                toast.kind === 'error' ? tokens.danger : tokens.accent,
            },
          ]}
        >
          {toast.kind === 'error' ? (
            <ThemeText
              styles={[styles.bang, { color: tokens.onAccent }]}
              content="!"
            />
          ) : (
            <ThemeIcon
              iconName="Check"
              size={14}
              strokeWidth={3}
              colorOverride={tokens.onAccent}
            />
          )}
        </View>
      )}
      <View
        style={[
          styles.textWrap,
          { maxWidth: maxWidth - COMPACT_PAD_X * 2 - ICON_SLOT },
        ]}
      >
        <ThemeText
          styles={styles.text}
          CustomNumberOfLines={3}
          content={t(toast.title)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: COMPACT_PAD_X,
    paddingVertical: COMPACT_PAD_Y,
  },
  icon: { marginRight: 12 },
  disc: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  bang: {
    fontFamily: FONT.Title_Medium,
    fontSize: 14,
    lineHeight: 18,
    includeFontPadding: false,
  },
  textWrap: { flexShrink: 1 },
  text: {
    fontSize: 15,
    lineHeight: COMPACT_LINE_HEIGHT,
    includeFontPadding: false,
  },
});
