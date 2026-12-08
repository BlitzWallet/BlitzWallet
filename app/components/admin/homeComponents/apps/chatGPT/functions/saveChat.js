import customUUID from '../../../../../../functions/customUUID';

export default function saveChatGPTChat({
  savedConversation,
  chatHistory,
  newChats,
  saveChatGPTConversation,
  navigate,
  errorMessage,
}) {
  try {
    const currentTime = new Date();

    let savedHistory = Array.isArray(savedConversation)
      ? [...savedConversation]
      : [];

    const filteredHistory = savedHistory.find(
      item => item.uuid === chatHistory.uuid,
    );

    let newChatHistoryObject = {};

    if (filteredHistory) {
      newChatHistoryObject = {...filteredHistory};
      newChatHistoryObject['conversation'] = [
        ...filteredHistory.conversation,
        ...newChats,
      ];
      newChatHistoryObject['lastUsed'] = currentTime;
    } else {
      newChatHistoryObject['conversation'] = [
        ...chatHistory.conversation,
        ...newChats,
      ];
      newChatHistoryObject['firstQuery'] = newChats[0].content;
      newChatHistoryObject['lasdUsed'] = currentTime;
      newChatHistoryObject['uuid'] = customUUID();
      savedHistory.push(newChatHistoryObject);
    }

    const newHisotry = filteredHistory
      ? savedHistory.map(item => {
          if (item.uuid === newChatHistoryObject.uuid)
            return newChatHistoryObject;
          else return item;
        })
      : savedHistory;

    saveChatGPTConversation(newHisotry);

    navigate.popTo('HomeAdmin');
  } catch (err) {
    console.log(err);
    navigate.navigate('ErrorScreen', {
      errorMessage: errorMessage,
    });
  }
}
