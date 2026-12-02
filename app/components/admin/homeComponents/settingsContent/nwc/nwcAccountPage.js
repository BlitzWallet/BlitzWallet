import { useNavigation } from '@react-navigation/native';
import { GlobalThemeView } from '../../../../../functions/CustomElements';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import CustomScrollView from '../../../../../functions/CustomElements/scrollView';
import { CENTER, MAX_WEB_CONTENT_WIDTH } from '../../../../../constants';
import { useGlobalContextProvider } from '../../../../../../context-store/context';
import { useGlobalContactsInfo } from '../../../../../../context-store/globalContacts';
import createNWCConnectionString, {
  getNWCLud16,
} from '../../../../../functions/nwc/createConnectionString';
import { useNodeContext } from '../../../../../../context-store/nodeContext';
import { displayDenominationWithDust } from '../../../../../functions/displayCorrectDenomination';
import { useTranslation } from 'react-i18next';
import TopBar from '../../../../../functions/CustomElements/redesign/TopBar';
import IconButton from '../../../../../functions/CustomElements/redesign/IconButton';
import ListRow from '../../../../../functions/CustomElements/redesign/ListRow';
import ListCard from '../../../../../functions/CustomElements/redesign/ListCard';
import Disc from '../../../../../functions/CustomElements/redesign/Disc';
import { FADE_TOP } from '../../../../../functions/CustomElements/redesign/TopFade';
import { useGlobalInsets } from '../../../../../../context-store/insetsProvider';

export default function NWCAccountPage(props) {
  const navigate = useNavigation();
  const { masterInfoObject, toggleNWCInformation } = useGlobalContextProvider();
  const { globalContactsInformation } = useGlobalContactsInfo();
  const accountID = props?.route?.params?.accountID;
  const savedData = masterInfoObject?.NWC?.accounts?.[accountID] || {};
  const { fiatStats } = useNodeContext();
  const { t } = useTranslation();
  const { bottomPadding } = useGlobalInsets();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;

  const handleDelete = () => {
    const updatedAccounts = { ...(masterInfoObject?.NWC?.accounts || {}) };
    delete updatedAccounts[accountID];
    toggleNWCInformation({ accounts: updatedAccounts });
    navigate.goBack();
  };

  const enabledPermissionsCount = Object.values(
    savedData?.permissions || {},
  ).filter(Boolean).length;

  const renewalPeriod = savedData?.budgetRenewalSettings?.option
    ? t(
        `settings.nwc.authRequest.period.${savedData.budgetRenewalSettings.option.toLowerCase()}`,
      )
    : '';

  const budgetAmount =
    typeof savedData?.budgetRenewalSettings?.amount === 'number'
      ? displayDenominationWithDust({
          amount: savedData.budgetRenewalSettings.amount,
          masterInfoObject,
          fiatStats,
        })
      : null;

  const budgetSummary = budgetAmount
    ? `${budgetAmount.text}${renewalPeriod ? ` ${renewalPeriod}` : ''}`
    : t('constants.unlimited');

  const connectionString = createNWCConnectionString({
    publicKey: savedData.publicKey,
    connectionSecret: savedData.secret,
    lud16: getNWCLud16(
      masterInfoObject,
      globalContactsInformation?.myProfile?.uniqueName,
    ),
  });

  const editableItems = [
    {
      key: 'name',
      label: t('settings.nwc.accountPage.nameLabel'),
      value: savedData.accountName,
      screen: 'CreateNWCName',
      icon: 'Pencil',
    },
    {
      key: 'permissions',
      label: t('settings.nwc.accountPage.permissionsLabel'),
      value: t('settings.nwc.accountPage.permissionsCount', {
        count: enabledPermissionsCount,
      }),
      screen: 'CreateNWCPermissions',
      name: savedData.accountName,
      icon: 'ShieldCheck',
    },
    {
      key: 'budget',
      label: t('settings.nwc.accountPage.amountLabel'),
      value: budgetSummary,
      valueDust: !!budgetAmount?.isDust,
      screen: 'CreateNWCAmount',
      icon: 'Target',
    },
  ];

  return (
    <GlobalThemeView edgeToEdge useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          fade
          title={savedData.accountName}
          right={
            <IconButton
              icon={'Trash2'}
              label={'settings.nwc.accountPage.deleteAccount'}
              onPress={() => {
                navigate.navigate('ConfirmDialog', {
                  title: t('settings.nwc.deleteDialog.title'),
                  message: t('settings.nwc.deleteDialog.message', {
                    name: savedData.accountName,
                  }),
                  cancelLabel: t('constants.cancel'),
                  confirmLabel: t('constants.delete'),
                  onConfirm: handleDelete,
                });
              }}
            />
          }
        />
        <CustomScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: bottomPadding },
          ]}
        >
          <ListCard>
            {editableItems.map((item, index) => (
              <ListRow
                key={item.key}
                lead={<Disc icon={item.icon} />}
                title={item.label}
                value={item.value}
                valueDust={item.valueDust}
                trailing="value"
                showChevron={true}
                onPress={() =>
                  navigate.navigate(item.screen, {
                    accountID,
                    mode: 'edit',
                    accountName: item.name,
                  })
                }
              />
            ))}
          </ListCard>

          {/* Connections an app created itself (NWC-08) have no secret to show. */}
          {!!savedData.secret && (
            <ListCard style={{ marginTop: 10 }}>
              <ListRow
                lead={<Disc icon={'QrCode'} />}
                title={t('settings.nwc.accountPage.viewSecretLabel')}
                showChevron={true}
                onPress={() => {
                  navigate.navigate('CustomHalfModal', {
                    wantedContent: 'nwcConnectionString',
                    data: connectionString,
                    accountName: savedData.accountName,
                  });
                }}
              />
            </ListCard>
          )}
        </CustomScrollView>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    ...CENTER,
  },
  scrollContent: {
    paddingTop: FADE_TOP,
    flexGrow: 1,
  },
});
