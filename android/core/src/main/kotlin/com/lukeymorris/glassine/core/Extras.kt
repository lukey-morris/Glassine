package com.lukeymorris.glassine.core

import kotlinx.serialization.Serializable

/** A filter, flash, extension tube or anything else that goes on the camera. The list is this phone's own, unless it shares a log. */
@Serializable
data class Extra(
    val name: String,
    val accessory: Boolean = false,
    /** Comes off after one shot. Otherwise it stays on for the roll. */
    val once: Boolean = false,
    /** The flash power typed last, like "1/4". */
    val power: String? = null,
) {
    val id get() = name.lowercase()
    val hasPower get() = id == "flash"
    /** As it's written on a frame. */
    val text get() = listOf(name, if (hasPower) Extras.clean(power ?: "") else "").filter { it.isNotEmpty() }.joinToString(" ")

    internal fun matches(entry: String) = entry.lowercase().let { it == id || (hasPower && it.startsWith("$id ")) }
}

/** What was on the camera is kept in a frame's filter field, like "Yellow, Flash 1/4", so every version of the desktop app can read it. */
object Extras {
    val starter = listOf(
        Extra("Yellow"), Extra("Orange"), Extra("Red"), Extra("Green"), Extra("Polariser", once = true), Extra("ND", once = true), Extra("ND grad", once = true),
        Extra("Infrared R72", once = true), Extra("Close-up", once = true), Extra("Flash", accessory = true, once = true), Extra("Extension tube", accessory = true, once = true),
    )

    /** One name: commas would split it. */
    fun clean(s: String) = s.replace(',', ' ').split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ")
    fun entries(text: String?) = (text ?: "").split(",").map { it.trim() }.filter { it.isNotEmpty() }
    private fun joined(all: List<String>) = all.joinToString(", ").ifEmpty { null }

    fun isOn(e: Extra, text: String?) = entries(text).any(e::matches)
    /** Typed before there was a list, or taken off it since. */
    fun others(text: String?, list: List<Extra>) = entries(text).filter { t -> list.none { it.matches(t) } }
    fun power(text: String?, e: Extra) = entries(text).firstOrNull(e::matches)?.drop(e.name.length + 1) ?: ""

    fun adding(e: Extra, text: String?) = joined(entries(removing(e, text)) + e.text)
    fun removing(e: Extra, text: String?) = joined(entries(text).filterNot(e::matches))
    fun removing(entry: String, text: String?) = joined(entries(text) - entry)
    /** Changes the power where it stands in the list. */
    fun setting(e: Extra, text: String?) = joined(entries(text).map { if (e.matches(it)) e.text else it })

    /** What's still on after a shot. */
    fun staying(text: String?, list: List<Extra>) = joined(entries(text).filter { t -> list.any { it.matches(t) && !it.once } })
    /** What's only on for one shot. */
    fun once(text: String?, list: List<Extra>) = entries(text).filter { t -> list.any { it.matches(t) && it.once } }
}
