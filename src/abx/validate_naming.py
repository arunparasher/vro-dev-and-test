# Sample Python ABX Action: Validate naming prefix before provisioning

def handler(context, inputs):
    names = inputs.get("resourceNames") or []
    props = dict(inputs.get("customProperties") or {})
    env = props.get("environment", "dev")

    context.log("Validating resource names for environment:", env)

    for name in names:
        if env == "prod" and not str(name).startswith("prod-"):
            raise ValueError(f"Production VM '{name}' must start with 'prod-'")

    props["namingChecked"] = True
    return {"customProperties": props}
