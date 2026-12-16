/**
 * Sample Node.js ABX Action: Tag and enrich VM customProperties on compute.provision.pre
 */

exports.handler = async function (context, inputs) {
    const env = (inputs.customProperties && inputs.customProperties.environment) || 'dev';
    const apiSecret = context.getSecret('cmdbApiKey');

    context.log('Enriching provisioning payload for environment:', env);

    let cmdbTag = 'unregistered';
    if (apiSecret) {
        const res = await context.request({
            url: '/api/cmdb/tags',
            method: 'POST',
            headers: { 'x-api-key': apiSecret },
            body: {
                names: inputs.resourceNames || [],
                environment: env
            }
        });
        if (res.statusCode === 200 && res.body && res.body.tag) {
            cmdbTag = res.body.tag;
        }
    }

    return {
        customProperties: Object.assign({}, inputs.customProperties || {}, {
            cmdbTag: cmdbTag,
            enrichedBy: 'abx-sample-tagger'
        })
    };
};
