import React from 'react'

/** Six lines of a long message; the rest when it is asked for. */
export const Clamp: React.FC<{ readonly text: string }> = (props) => {
  const ref = React.useRef<HTMLDivElement>(null)
  const [more, setMore] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el || open) return
    const measure = () => setMore(el.scrollHeight > el.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [props.text, open])
  return (
    <>
      <div ref={ref} className={open ? '' : 'six'}>
        {props.text}
      </div>
      {more || open ? (
        <button className="link" onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show all'}
        </button>
      ) : null}
    </>
  )
}
