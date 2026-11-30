/**
 * Single place where the world opens external links.
 * On desktop it opens a new tab. While a VR session is running, the XR layer
 * installs a handler that asks for confirmation inside the headset first,
 * because leaving immersive mode by surprise is jarring.
 */
let handler = null

export function setLinkHandler(_handler)
{
    handler = _handler
}

export default function openLink(_href)
{
    if(handler && handler(_href))
    {
        return
    }

    window.open(_href, '_blank')
}
