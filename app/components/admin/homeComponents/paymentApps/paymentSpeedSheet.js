import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { TYPE } from '../../../../constants';
import { useTheme } from '../../../../../context-store/theme';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { ThemeText } from '../../../../functions/CustomElements';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import { formatFiat } from '../../../../functions/displayAmount';
import { platformName } from '../../../../functions/peer/constants';
import { splitExample } from '../../../../functions/peer/peerText';
import OnchainSpeedSheet from '../sendBitcoin/components/onchainSpeedSheet';
import PlatformLogo from './platformLogo';

// Speed, and for a payment to someone else whether several buyers may each pay
// part of it. The example shows what would arrive either way.
export default function PaymentSpeedSheet({
  split,
  setContentHeight,
  handleBackPressFunction,
  ...speed
}) {
  const { t } = useTranslation();
  const { tokens } = useTheme();
  const { masterInfoObject } = useGlobalContextProvider();
  const [enabled, setEnabled] = useState(!!split?.enabled);

  const toggle = () => {
    setEnabled(!enabled);
    split.onChange(!enabled);
  };
  const parts = split ? splitExample(split.receives, enabled) : [];

  return (
    <CustomScrollView
      style={styles.fill}
      contentContainerStyle={styles.content}
      // 49 = sheet grabber (15) + bottom padding (34).
      onContentSizeChange={(_, height) =>
        setContentHeight(Math.round(height) + 49)
      }
    >
      <OnchainSpeedSheet
        {...speed}
        handleBackPressFunction={handleBackPressFunction}
      />
      {!!split && (
        <View style={styles.split}>
          <ListCard>
            {split.available ? (
              <ListRow
                title={t('paymentApps.split.title')}
                trailing="switch"
                value={enabled}
                onPress={toggle}
              />
            ) : (
              <ListRow
                title={t('paymentApps.split.title')}
                sub={t('paymentApps.split.minimum', { amount: split.minimum })}
              />
            )}
          </ListCard>
          <ThemeText
            variant="hint"
            styles={styles.hint}
            content={t('paymentApps.split.hint')}
          />
          {split.available && (
            <>
              <ThemeText
                styles={[styles.heading, { color: tokens.ink }]}
                content={t('paymentApps.split.example')}
              />
              <ListCard>
                {parts.map((amount, index) => (
                  <ListRow
                    key={index}
                    lead={<PlatformLogo platform={split.platform} size={36} />}
                    title={formatFiat(amount, split.currency, {
                      masterInfoObject,
                    })}
                    sub={
                      enabled
                        ? t('paymentApps.split.part', {
                            app: platformName(split.platform),
                            number: index + 1,
                            total: parts.length,
                          })
                        : t('paymentApps.split.one', {
                            app: platformName(split.platform),
                          })
                    }
                  />
                ))}
              </ListCard>
            </>
          )}
        </View>
      )}
    </CustomScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingBottom: 20 },
  split: { marginTop: 20 },
  hint: { marginTop: 8, marginHorizontal: 4 },
  heading: {
    ...TYPE.rowTitle,
    marginTop: 20,
    marginBottom: 10,
    includeFontPadding: false,
  },
});
