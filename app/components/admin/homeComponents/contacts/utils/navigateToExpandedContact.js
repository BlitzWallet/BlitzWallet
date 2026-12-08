import { useCallback } from 'react';
import { useNavigation } from '@react-navigation/native';
import { useGlobalContactsInfo } from '../../../../../../context-store/globalContacts';
import { crashlyticsLogReport } from '../../../../../functions/crashlyticsLogs';

/**
 * Returns a stable `navigateToExpandedContact(contact)` callback.
 * If the contact has not yet been marked as added, it will be marked
 * before navigation — consistent behaviour across ContactsPage and ExpandedTx.
 */
export function useNavigateToContact() {
  const navigate = useNavigation();
  const { updateContacts } = useGlobalContactsInfo();

  const navigateToExpandedContact = useCallback(
    async (contact, fromPage) => {
      try {
        crashlyticsLogReport('Navigating to expanded contact');

        if (!contact.isAdded) {
          updateContacts(list =>
            list.map(c =>
              c.uuid === contact.uuid ? { ...c, isAdded: true } : c,
            ),
          );
        }

        requestAnimationFrame(() => {
          if (fromPage === 'expandedTx') {
            navigate.replace('ExpandedContactsPage', { uuid: contact.uuid });
          } else {
            navigate.navigate('ExpandedContactsPage', { uuid: contact.uuid });
          }
        });
      } catch (err) {
        console.log('Error navigating to expanded contact', err);
        requestAnimationFrame(() => {
          if (fromPage === 'expandedTx') {
            navigate.replace('ExpandedContactsPage', { uuid: contact.uuid });
          } else {
            navigate.navigate('ExpandedContactsPage', { uuid: contact.uuid });
          }
        });
      }
    },
    [updateContacts, navigate],
  );

  return navigateToExpandedContact;
}
