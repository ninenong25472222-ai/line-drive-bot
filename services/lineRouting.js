const TEST_SOURCE_GROUP_ID = "C04cfcf9eeeae0b36bd8d22122d252928";
const PRODUCTION_SOURCE_GROUP_ID = "C6a954d191660bcbeb24433dc8f24483d";

function cleanGroupId(value = "") {
    return String(value || "").trim();
}

function getEventGroupId(event) {
    return cleanGroupId(event?.source?.groupId);
}

function getAllowedSourceGroupIds(sourceGroupIds, { includeLegacyTestGroup = true } = {}) {
    const configuredGroupIds = (Array.isArray(sourceGroupIds)
        ? sourceGroupIds
        : String(sourceGroupIds || "").split(/[\s,;]+/))
        .map(cleanGroupId)
        .filter(Boolean);

    if (!configuredGroupIds.length) {
        return [];
    }

    return [...new Set([
        ...configuredGroupIds,
        ...(includeLegacyTestGroup ? [TEST_SOURCE_GROUP_ID] : [])
    ])];
}

function isAllowedSourceGroup(event, sourceGroupIds, options) {
    const allowedGroupIds = getAllowedSourceGroupIds(sourceGroupIds, options);

    return allowedGroupIds.includes(
        getEventGroupId(event)
    );
}

function blockedGroups(env) {
    return new Set([ PRODUCTION_SOURCE_GROUP_ID, TEST_SOURCE_GROUP_ID,
        ...getAllowedSourceGroupIds(env.SOURCE_GROUP_IDS),
        ...getAllowedSourceGroupIds(env.SOURCE_GROUP_ID)
    ].map(id => id.toLowerCase()));
}

function canSendToDestination(event, destinationGroupId, env = process.env) {
    const source = getEventGroupId(event);
    const destination = cleanGroupId(destinationGroupId);
    const blocked = blockedGroups(env);
    blocked.add(source.toLowerCase());
    return Boolean(destination && source && event?.source?.type === "group"
        && !blocked.has(destination.toLowerCase()));
}

module.exports = {
    blockedGroups,
    TEST_SOURCE_GROUP_ID,
    getEventGroupId,
    getAllowedSourceGroupIds,
    isAllowedSourceGroup,
    canSendToDestination
};
